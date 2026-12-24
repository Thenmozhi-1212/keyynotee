"""Overview endpoint.

Implements rules from guide section 5:
- GET /overview returns everything the page shows in one call:
  counts, needs-attention list (ordered), guests by group, readiness by division,
  event-day counters, and now-and-next segment.
- Server time in Asia/Kolkata on the event date, never client clock.
- Rehearsal mode sends ?at=HH:MM override.
- Capacity warning included only when hall_capacity is not null and confirmed exceeds it.
"""
from __future__ import annotations

from datetime import date, datetime, time, timedelta
from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth import SessionInfo, get_event_settings, require_session
from app.db import get_db
from app.models import (
    Division, Guest, Issue, Person, Reply, RunOfShow, Task,
)
from app.routers.run_of_show import run_of_show_dict
from app.time_utils import format_time, parse_time, to_ist, utcnow

router = APIRouter(tags=["overview"])

GROUP_CONFIG = [
    {"group": "inf", "label": "Influencer", "target": 40},
    {"group": "int", "label": "International", "target": 15},
    {"group": "mod", "label": "Model", "target": 25},
    {"group": "biz", "label": "Business & Media", "target": 15},
    {"group": "fam", "label": "Friends & Family", "target": 10},
]


@router.get("/overview")
def get_overview(
    at: str | None = Query(default=None, description="Rehearsal time override (HH:MM)"),
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    ev = get_event_settings(db)
    now_utc = utcnow()
    now_ist = to_ist(now_utc)
    today_ist = now_ist.date()

    # Determine simulation time / day
    rehearsal_time: time | None = parse_time(at) if at else None
    if rehearsal_time:
        on_day = True
        now_time = rehearsal_time
    else:
        on_day = (today_ist == ev.event_date)
        now_time = now_ist.time()

    now_min = now_time.hour * 60 + now_time.minute

    # 1. Guests queries
    all_guests = db.scalars(
        select(Guest).where(Guest.deleted_at.is_(None))
    ).all()

    confirmed_guests = [g for g in all_guests if g.reply == Reply.CONFIRMED]
    pending_guests = [g for g in all_guests if g.reply == Reply.PENDING]
    waitlist_guests = [g for g in all_guests if g.reply == Reply.WAITLIST]
    declined_guests = [g for g in all_guests if g.reply == Reply.DECLINED]

    confirmed_count = len(confirmed_guests)
    seated_count = sum(1 for g in confirmed_guests if g.seat_id)
    checked_in_count = sum(1 for g in confirmed_guests if g.checked_in_at)
    release_signed_count = sum(1 for g in confirmed_guests if g.release_signed_at)
    snacks_served_count = sum(1 for g in all_guests if g.snack_at)
    hampers_issued_count = sum(1 for g in all_guests if g.hamper_issued_at)
    still_to_reply_count = len(pending_guests) + len(waitlist_guests)

    # 2. Team and Divisions
    people = db.scalars(select(Person)).all()
    divisions = db.scalars(select(Division).order_by(Division.name.asc())).all()
    team_arrived_count = sum(1 for p in people if p.arrived_at)
    division_names = {d.id: d.name for d in divisions}

    # 3. Tasks
    tasks = db.scalars(select(Task)).all()
    tasks_done = [t for t in tasks if t.status.lower() == "done"]
    tasks_blocked = [t for t in tasks if t.status.lower() == "blocked"]

    # Overdue calculation: status != done and due_date < today
    overdue_tasks = []
    for t in tasks:
        due_d = ev.event_date - timedelta(days=t.due_offset_days)
        if t.status.lower() != "done" and due_d < today_ist:
            overdue_tasks.append(t)

    # Overdue or blocked count (counted once per task)
    overdue_or_blocked_set = set(t.id for t in tasks_blocked) | set(t.id for t in overdue_tasks)

    # 4. Issues
    open_issues = db.scalars(
        select(Issue).where(Issue.status != "resolved").order_by(Issue.logged_at.desc())
    ).all()

    # 5. Needs Attention List (in strict order)
    attention = []
    # a. Blocked tasks
    for t in tasks_blocked:
        owner_name = None
        div_name = "Tasks"
        if t.owner_person_id:
            p = next((x for x in people if x.id == t.owner_person_id), None)
            if p and p.division_id:
                div_name = division_names.get(p.division_id, "Tasks")
        attention.append({
            "tone": "bad",
            "kind": "Blocked",
            "title": t.title,
            "subtitle": div_name,
            "page": "tasks",
        })

    # b. Overdue tasks (not blocked)
    for t in overdue_tasks:
        if t.status.lower() != "blocked":
            due_d = ev.event_date - timedelta(days=t.due_offset_days)
            attention.append({
                "tone": "bad",
                "kind": "Overdue",
                "title": t.title,
                "subtitle": f"was due {due_d.isoformat()}",
                "page": "tasks",
            })

    # c. Open issues
    for i in open_issues:
        sev = (i.severity or "low").lower()
        tone = "bad" if sev in ("high", "critical") else "warn"
        attention.append({
            "tone": tone,
            "kind": "Issue",
            "title": i.text,
            "subtitle": i.owner or "Logged by team",
            "page": "issues",
        })

    # d. Unseated confirmed guests
    unseated = confirmed_count - seated_count
    if unseated > 0:
        attention.append({
            "tone": "warn",
            "kind": "Seating",
            "title": f"{unseated} confirmed guests have no seat yet",
            "subtitle": "Seating",
            "page": "seating",
        })

    # e. Unsigned release confirmed guests
    norel = confirmed_count - release_signed_count
    if norel > 0:
        attention.append({
            "tone": "warn",
            "kind": "Release",
            "title": f"{norel} confirmed guests have not signed the recording release",
            "subtitle": "Guests",
            "page": "guests",
        })

    # 6. Guests by Group
    guests_by_group = []
    for gcfg in GROUP_CONFIG:
        gkey = gcfg["group"]
        grp_guests = [g for g in all_guests if g.group.value == gkey]
        g_conf = sum(1 for g in grp_guests if g.reply == Reply.CONFIRMED)
        g_pend = sum(1 for g in grp_guests if g.reply == Reply.PENDING)
        g_wait = sum(1 for g in grp_guests if g.reply == Reply.WAITLIST)
        g_decl = sum(1 for g in grp_guests if g.reply == Reply.DECLINED)
        g_seat = sum(1 for g in grp_guests if g.reply == Reply.CONFIRMED and g.seat_id)
        guests_by_group.append({
            "group": gkey,
            "label": gcfg["label"],
            "target": gcfg["target"],
            "confirmed": g_conf,
            "pending": g_pend,
            "waitlist": g_wait,
            "declined": g_decl,
            "invited": len(grp_guests),
            "seated": g_seat,
        })

    # 7. Readiness by Division
    # Link tasks to divisions via owner_person
    person_div_map = {p.id: p.division_id for p in people if p.division_id}
    readiness_by_division = []
    for d in divisions:
        div_tasks = [
            t for t in tasks
            if t.owner_person_id and person_div_map.get(t.owner_person_id) == d.id
        ]
        d_total = len(div_tasks)
        d_done = sum(1 for t in div_tasks if t.status.lower() == "done")
        pct = round((d_done / d_total) * 100) if d_total > 0 else 0
        readiness_by_division.append({
            "division_id": str(d.id),
            "division_name": d.name,
            "done": d_done,
            "total": d_total,
            "pct": pct,
        })

    # 8. Event-Day Counters
    event_day_counters = {
        "checked_in": checked_in_count,
        "seated": seated_count,
        "snacks_served": snacks_served_count,
        "hampers_issued": hampers_issued_count,
        "team_arrived": team_arrived_count,
        "release_signed": release_signed_count,
        "max_guests": max(1, confirmed_count),
        "max_team": max(1, len(people)),
    }

    # 9. Run of Show: Now and Next
    segments = db.scalars(
        select(RunOfShow).order_by(RunOfShow.start_time.asc())
    ).all()

    cur_seg: RunOfShow | None = None
    next_seg: RunOfShow | None = None
    show_status = "scheduled"

    if on_day:
        for s in segments:
            s_start = s.start_time.hour * 60 + s.start_time.minute
            s_end = s_start + s.length_min
            if s_start <= now_min < s_end:
                cur_seg = s
            elif now_min < s_start and next_seg is None:
                next_seg = s

        if cur_seg is not None:
            show_status = "live"
        elif next_seg is not None:
            show_status = "upcoming"
        elif segments and now_min >= (segments[-1].start_time.hour * 60 + segments[-1].start_time.minute + segments[-1].length_min):
            show_status = "complete"
    else:
        next_seg = segments[0] if segments else None

    # Resolve segment owner names
    owner_ids = [s.owner_person_id for s in (cur_seg, next_seg) if s and s.owner_person_id]
    owner_names = {}
    if owner_ids:
        rows = db.scalars(select(Person).where(Person.id.in_(owner_ids))).all()
        for p in rows:
            owner_names[p.id] = p.name

    now_and_next = {
        "on_day": on_day,
        "status": show_status,
        "time": format_time(now_time),
        "current": run_of_show_dict(cur_seg, owner_names.get(cur_seg.owner_person_id)) if cur_seg else None,
        "next": run_of_show_dict(next_seg, owner_names.get(next_seg.owner_person_id)) if next_seg else None,
    }

    # 10. Counts summary
    days_to_event = (ev.event_date - today_ist).days
    counts = {
        "days_to_event": days_to_event,
        "confirmed": confirmed_count,
        "pending": len(pending_guests),
        "waitlist": len(waitlist_guests),
        "declined": len(declined_guests),
        "total_guests": len(all_guests),
        "still_to_reply": still_to_reply_count,
        "seated": seated_count,
        "checked_in": checked_in_count,
        "tasks_done": len(tasks_done),
        "tasks_total": len(tasks),
        "tasks_overdue": len(overdue_tasks),
        "tasks_blocked": len(tasks_blocked),
        "overdue_or_blocked": len(overdue_or_blocked_set),
        "open_issues": len(open_issues),
        "team_confirmed": len(people),
        "team_divisions": len(divisions),
    }

    # 11. Capacity warnings (warn-only)
    warnings = []
    if ev.hall_capacity is not None and confirmed_count > ev.hall_capacity:
        warnings.append({
            "code": "capacity_exceeded",
            "confirmed": confirmed_count,
            "capacity": ev.hall_capacity,
        })

    response: dict[str, Any] = {
        "counts": counts,
        "needs_attention": attention,
        "guests_by_group": guests_by_group,
        "readiness_by_division": readiness_by_division,
        "event_day_counters": event_day_counters,
        "now_and_next": now_and_next,
    }
    if warnings:
        response["warnings"] = warnings

    return response
