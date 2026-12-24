"""Invitations and message templates endpoints.

Implements rules from guide section 6:
- GET /invitations: returns guests with 5 stages, stage totals computed over all guests, default per_page=15
- PUT /guests/:id/invite-stages/:stage: {ticked: true|false}, today's date on tick, delete on untick, idempotent
- POST /invitations/tick-all: ticks stage for all matching guests not yet ticked, in one transaction
- GET /message-templates, PUT /message-templates/:stage, POST /message-templates/:stage/reset
- GET /guests/:id/message/:stage: fills placeholders {name}, {date}, {location}, {parking}, {link}. Nothing is sent.
"""
from __future__ import annotations

import uuid
from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.auth import SessionInfo, get_event_settings, require_session
from app.bootstrap import DEFAULT_TEMPLATES
from app.db import get_db
from app.errors import ApiError
from app.models import (
    EventSettings, Group, Guest, GuestInviteStage, MessageTemplate, ParkingSlot,
    Reply, Stage,
)

from app.routers.guests import guest_dict
from app.time_utils import format_ist

router = APIRouter(tags=["invitations"])

DEFAULT_RSVP_LINK = "https://w2f.app/rsvp"


class TickIn(BaseModel):
    ticked: bool = True


class TickAllIn(BaseModel):
    stage: Stage
    filter: dict[str, Any] | None = None


class TemplateUpdateIn(BaseModel):
    body: str = Field(min_length=1)


@router.get("/invitations")
def list_invitations(
    group: Group | None = None,
    reply: Reply | None = None,
    q: str | None = None,
    page: int = Query(default=1, ge=1),
    per_page: int = Query(default=15, ge=1, le=500),
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    query = select(Guest).where(Guest.deleted_at.is_(None))

    if group:
        query = query.where(Guest.group == group)
    if reply:
        query = query.where(Guest.reply == reply)
    if q and q.strip():
        term = f"%{q.strip().lower()}%"
        query = query.where(
            or_(
                func.lower(Guest.name).like(term),
                func.lower(Guest.instagram).like(term),
                func.lower(Guest.phone).like(term),
                func.lower(Guest.pass_code).like(term),
                func.lower(Guest.role).like(term),
            )
        )

    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    guests = db.scalars(
        query.order_by(Guest.created_at.asc())
        .offset((page - 1) * per_page)
        .limit(per_page)
    ).all()

    # Fetch stages for these guests
    guest_ids = [g.id for g in guests]
    stages_map: dict[uuid.UUID, dict[str, str | None]] = {
        gid: {"s1": None, "s2": None, "s3": None, "s4": None, "s5": None}
        for gid in guest_ids
    }

    if guest_ids:
        stage_rows = db.scalars(
            select(GuestInviteStage).where(GuestInviteStage.guest_id.in_(guest_ids))
        ).all()
        for s in stage_rows:
            if s.guest_id in stages_map:
                stages_map[s.guest_id][s.stage.value] = s.ticked_on.isoformat()

    items = []
    for g in guests:
        gd = guest_dict(g)
        gd["stages"] = stages_map[g.id]
        items.append(gd)

    # Compute stage totals over all non-deleted guests
    # Count how many stages exist for non-deleted guests
    stage_totals = {"s1": 0, "s2": 0, "s3": 0, "s4": 0, "s5": 0}
    counts = db.execute(
        select(GuestInviteStage.stage, func.count(GuestInviteStage.id))
        .join(Guest, Guest.id == GuestInviteStage.guest_id)
        .where(Guest.deleted_at.is_(None))
        .group_by(GuestInviteStage.stage)
    ).all()

    for stg, cnt in counts:
        stage_val = stg.value if hasattr(stg, "value") else str(stg)
        if stage_val in stage_totals:
            stage_totals[stage_val] = cnt

    return {
        "items": items,
        "page": page,
        "per_page": per_page,
        "total": total,
        "stage_totals": stage_totals,
    }


@router.put("/guests/{guest_id}/invite-stages/{stage}")
def set_invite_stage(
    guest_id: uuid.UUID,
    stage: Stage,
    body: TickIn = TickIn(),
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    g = db.scalar(select(Guest).where(Guest.id == guest_id, Guest.deleted_at.is_(None)))
    if not g:
        raise ApiError(404, "not_found", "Guest not found.")

    existing = db.scalar(
        select(GuestInviteStage).where(
            GuestInviteStage.guest_id == guest_id,
            GuestInviteStage.stage == stage,
        )
    )

    today = date.today()
    if body.ticked:
        if not existing:
            row = GuestInviteStage(guest_id=guest_id, stage=stage, ticked_on=today)
            db.add(row)
            action = "tick_stage"
        else:
            action = "tick_stage_noop"
    else:
        if existing:
            db.delete(existing)
            action = "untick_stage"
        else:
            action = "untick_stage_noop"

    write_audit(
        db,
        sess,
        page="invitations",
        action=action,
        entity="guest",
        entity_id=str(guest_id),
        changed_fields=[stage.value],
    )
    db.commit()

    return {
        "guest_id": str(guest_id),
        "stage": stage.value,
        "ticked": body.ticked,
        "ticked_on": today.isoformat() if body.ticked else None,
    }


@router.post("/invitations/tick-all")
def tick_all(
    body: TickAllIn,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    filt = body.filter or {}
    query = select(Guest.id).where(Guest.deleted_at.is_(None))

    if "group" in filt and filt["group"]:
        query = query.where(Guest.group == filt["group"])
    if "reply" in filt and filt["reply"]:
        query = query.where(Guest.reply == filt["reply"])
    if "q" in filt and filt["q"]:
        term = f"%{str(filt['q']).strip().lower()}%"
        query = query.where(
            or_(
                func.lower(Guest.name).like(term),
                func.lower(Guest.instagram).like(term),
                func.lower(Guest.phone).like(term),
                func.lower(Guest.pass_code).like(term),
            )
        )

    all_matching_ids = set(db.scalars(query).all())

    # Find IDs that already have this stage ticked
    already_ticked = set(
        db.scalars(
            select(GuestInviteStage.guest_id).where(
                GuestInviteStage.guest_id.in_(all_matching_ids),
                GuestInviteStage.stage == body.stage,
            )
        ).all()
    ) if all_matching_ids else set()

    need_tick = all_matching_ids - already_ticked
    today = date.today()
    count = 0
    for gid in need_tick:
        db.add(GuestInviteStage(guest_id=gid, stage=body.stage, ticked_on=today))
        count += 1

    if count > 0:
        write_audit(
            db,
            sess,
            page="invitations",
            action="tick_all",
            entity="guest_invite_stages",
            changed_fields=[body.stage.value],
        )
    db.commit()

    return {"ticked": count, "stage": body.stage.value}


@router.get("/message-templates")
def list_message_templates(
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    templates = db.scalars(select(MessageTemplate).order_by(MessageTemplate.stage.asc())).all()
    return [{"stage": t.stage.value, "body": t.body} for t in templates]


@router.put("/message-templates/{stage}")
def update_message_template(
    stage: Stage,
    body: TemplateUpdateIn,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    tmpl = db.scalar(select(MessageTemplate).where(MessageTemplate.stage == stage))
    if not tmpl:
        tmpl = MessageTemplate(stage=stage, body=body.body)
        db.add(tmpl)
    else:
        tmpl.body = body.body

    write_audit(
        db,
        sess,
        page="invitations",
        action="update_template",
        entity="message_template",
        entity_id=stage.value,
        changed_fields=["body"],
    )
    db.commit()
    db.refresh(tmpl)
    return {"stage": tmpl.stage.value, "body": tmpl.body}


@router.post("/message-templates/{stage}/reset")
def reset_message_template(
    stage: Stage,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    tmpl = db.scalar(select(MessageTemplate).where(MessageTemplate.stage == stage))
    default_text = DEFAULT_TEMPLATES.get(stage, "")

    if not tmpl:
        tmpl = MessageTemplate(stage=stage, body=default_text)
        db.add(tmpl)
    else:
        tmpl.body = default_text

    write_audit(
        db,
        sess,
        page="invitations",
        action="reset_template",
        entity="message_template",
        entity_id=stage.value,
        changed_fields=["body"],
    )
    db.commit()
    db.refresh(tmpl)
    return {"stage": tmpl.stage.value, "body": tmpl.body}


@router.get("/guests/{guest_id}/message/{stage}")
def get_guest_message(
    guest_id: uuid.UUID,
    stage: Stage,
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    g = db.scalar(select(Guest).where(Guest.id == guest_id, Guest.deleted_at.is_(None)))
    if not g:
        raise ApiError(404, "not_found", "Guest not found.")

    tmpl = db.scalar(select(MessageTemplate).where(MessageTemplate.stage == stage))
    raw_body = tmpl.body if tmpl else DEFAULT_TEMPLATES.get(stage, "")

    ev = get_event_settings(db)

    # First name
    first_name = g.name.split()[0] if g.name else "Guest"
    # Event date
    ev_date = ev.event_date.strftime("%d %B %Y") if ev.event_date else "14 November 2026"
    # Venue location
    ev_location = ev.venue or "Broadway Cinemas, Coimbatore"
    # Parking
    parking_slot = db.scalar(
        select(ParkingSlot.slot_code).where(ParkingSlot.owner_id == g.id)
    )
    parking_text = f"Slot {parking_slot}" if parking_slot else "a slot will be shared at the gate"
    # RSVP Link
    rsvp_link = f"{DEFAULT_RSVP_LINK}?pass={g.pass_code}"

    placeholders = {
        "name": first_name,
        "date": ev_date,
        "location": ev_location,
        "parking": parking_text,
        "link": rsvp_link,
    }

    filled = (
        raw_body.replace("{name}", first_name)
        .replace("{date}", ev_date)
        .replace("{location}", ev_location)
        .replace("{parking}", parking_text)
        .replace("{link}", rsvp_link)
    )

    return {
        "guest_id": str(g.id),
        "stage": stage.value,
        "body": filled,
        "placeholders": placeholders,
        "raw_template": raw_body,
    }
