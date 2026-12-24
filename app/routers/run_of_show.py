"""Run of show endpoints.

Implements rules from guide section 5:
- GET /run-of-show, POST /run-of-show, PATCH /run-of-show/:id, DELETE /run-of-show/:id
- Fields: start_time, length_min (min 1), segment, note, owner_person_id, status
- End time is derived (start_time + length_min)
- New segments default to start at previous segment's end
- Changing start_time re-sorts sort_order by time
- Deleting a segment sets content_pieces.run_of_show_id to null; four cues deleted with it
- GET/POST/PATCH/DELETE /keynote-time-items for Keynote 1 time budget list (total returned as derived)
- Four stage-check ticks as event-level booleans (water, clicker, monitor, lapel)
"""
from __future__ import annotations

import uuid
from datetime import datetime, time, timedelta
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.auth import SessionInfo, get_event_settings, require_session
from app.db import get_db
from app.errors import ApiError
from app.models import (
    ContentPiece, EventSettings, KeynoteTimeItem, Person, RunOfShow, ShowStatus,
)
from app.time_utils import format_ist, format_time, parse_time

router = APIRouter(tags=["run_of_show"])


def add_minutes_to_time(t: time, minutes: int) -> time:
    dummy_dt = datetime(2026, 1, 1, t.hour, t.minute) + timedelta(minutes=minutes)
    return dummy_dt.time()


def run_of_show_dict(r: RunOfShow, owner_name: str | None = None) -> dict[str, Any]:
    end_t = add_minutes_to_time(r.start_time, r.length_min)
    return {
        "id": str(r.id),
        "start_time": format_time(r.start_time),
        "end_time": format_time(end_t),
        "length_min": r.length_min,
        "segment": r.segment,
        "note": r.note,
        "owner_person_id": str(r.owner_person_id) if r.owner_person_id else None,
        "owner_name": owner_name,
        "status": r.status.value,
        "cue_screen": r.cue_screen,
        "cue_sound": r.cue_sound,
        "cue_light": r.cue_light,
        "cue_camera": r.cue_camera,
        "sort_order": r.sort_order,
        "created_at": format_ist(r.created_at),
        "updated_at": format_ist(r.updated_at),
        "version": r.version,
    }


def resort_run_of_show(db: Session) -> None:
    items = db.scalars(select(RunOfShow).order_by(RunOfShow.start_time.asc())).all()
    for idx, it in enumerate(items):
        it.sort_order = idx


class RunOfShowCreate(BaseModel):
    start_time: str | None = None  # HH:MM
    length_min: int = Field(default=5, ge=1)
    segment: str = Field(min_length=1, max_length=200)
    note: str | None = None
    owner_person_id: uuid.UUID | None = None
    status: ShowStatus = ShowStatus.NOT_STARTED
    cue_screen: str | None = None
    cue_sound: str | None = None
    cue_light: str | None = None
    cue_camera: str | None = None


class RunOfShowUpdate(BaseModel):
    start_time: str | None = None
    length_min: int | None = Field(default=None, ge=1)
    segment: str | None = None
    note: str | None = None
    owner_person_id: uuid.UUID | None = None
    status: ShowStatus | None = None
    cue_screen: str | None = None
    cue_sound: str | None = None
    cue_light: str | None = None
    cue_camera: str | None = None


class StageChecksUpdate(BaseModel):
    water: bool | None = None
    clicker: bool | None = None
    monitor: bool | None = None
    lapel: bool | None = None


class KeynoteTimeCreate(BaseModel):
    segment: str = Field(min_length=1, max_length=200)
    minutes: Decimal = Field(default=Decimal(0), ge=0)
    sort_order: int = 0


class KeynoteTimeUpdate(BaseModel):
    segment: str | None = None
    minutes: Decimal | None = Field(default=None, ge=0)
    sort_order: int | None = None


@router.get("/run-of-show")
def list_run_of_show(
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    items = db.scalars(
        select(RunOfShow).order_by(RunOfShow.sort_order.asc(), RunOfShow.start_time.asc())
    ).all()

    owner_ids = [it.owner_person_id for it in items if it.owner_person_id]
    owners_map = {}
    if owner_ids:
        people = db.scalars(select(Person).where(Person.id.in_(owner_ids))).all()
        for p in people:
            owners_map[p.id] = p.name

    return [run_of_show_dict(it, owners_map.get(it.owner_person_id)) for it in items]


@router.post("/run-of-show", status_code=201)
def create_run_of_show_segment(
    body: RunOfShowCreate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    if body.owner_person_id:
        if not db.get(Person, body.owner_person_id):
            raise ApiError(400, "invalid_owner", "Owner person does not exist.")

    # Rule: New segments default to start at the previous segment's end
    if body.start_time:
        start_t = parse_time(body.start_time)
        if not start_t:
            raise ApiError(400, "invalid_time", "Invalid start_time format (HH:MM).")
    else:
        last = db.scalar(select(RunOfShow).order_by(RunOfShow.start_time.desc()).limit(1))
        if last:
            start_t = add_minutes_to_time(last.start_time, last.length_min)
        else:
            start_t = time(14, 30)

    segment = RunOfShow(
        start_time=start_t,
        length_min=body.length_min,
        segment=body.segment.strip(),
        note=body.note,
        owner_person_id=body.owner_person_id,
        status=body.status,
        cue_screen=body.cue_screen,
        cue_sound=body.cue_sound,
        cue_light=body.cue_light,
        cue_camera=body.cue_camera,
    )
    db.add(segment)
    db.flush()

    resort_run_of_show(db)
    write_audit(
        db,
        sess,
        page="run_of_show",
        action="create_segment",
        entity="run_of_show",
        entity_id=str(segment.id),
        changed_fields=["segment", "start_time", "length_min"],
    )
    db.commit()
    db.refresh(segment)
    return run_of_show_dict(segment)


@router.get("/run-of-show/stage-checks")
def get_stage_checks(
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    ev = get_event_settings(db)
    return {
        "water": ev.water,
        "clicker": ev.clicker,
        "monitor": ev.monitor,
        "lapel": ev.lapel,
    }


@router.patch("/run-of-show/stage-checks")
def update_stage_checks(
    body: StageChecksUpdate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    ev = get_event_settings(db)
    changed = []
    if body.water is not None:
        ev.water = body.water
        changed.append("water")
    if body.clicker is not None:
        ev.clicker = body.clicker
        changed.append("clicker")
    if body.monitor is not None:
        ev.monitor = body.monitor
        changed.append("monitor")
    if body.lapel is not None:
        ev.lapel = body.lapel
        changed.append("lapel")

    if changed:
        write_audit(
            db,
            sess,
            page="run_of_show",
            action="update_stage_checks",
            entity="event_settings",
            entity_id=str(ev.id),
            changed_fields=changed,
        )
    db.commit()
    db.refresh(ev)
    return {
        "water": ev.water,
        "clicker": ev.clicker,
        "monitor": ev.monitor,
        "lapel": ev.lapel,
    }


@router.patch("/run-of-show/{segment_id}")
def update_run_of_show_segment(
    segment_id: uuid.UUID,
    body: RunOfShowUpdate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    seg = db.get(RunOfShow, segment_id)
    if not seg:
        raise ApiError(404, "not_found", "Run of show segment not found.")

    changed = []
    re_sort = False
    if body.start_time is not None:
        t = parse_time(body.start_time)
        if not t:
            raise ApiError(400, "invalid_time", "Invalid start_time format (HH:MM).")
        seg.start_time = t
        re_sort = True
        changed.append("start_time")
    if body.length_min is not None:
        seg.length_min = body.length_min
        changed.append("length_min")
    if body.segment is not None:
        seg.segment = body.segment.strip()
        changed.append("segment")
    if body.note is not None or "note" in body.model_fields_set:
        seg.note = body.note
        changed.append("note")
    if body.owner_person_id is not None or "owner_person_id" in body.model_fields_set:
        if body.owner_person_id and not db.get(Person, body.owner_person_id):
            raise ApiError(400, "invalid_owner", "Owner person does not exist.")
        seg.owner_person_id = body.owner_person_id
        changed.append("owner_person_id")
    if body.status is not None:
        seg.status = body.status
        changed.append("status")
    if body.cue_screen is not None or "cue_screen" in body.model_fields_set:
        seg.cue_screen = body.cue_screen
        changed.append("cue_screen")
    if body.cue_sound is not None or "cue_sound" in body.model_fields_set:
        seg.cue_sound = body.cue_sound
        changed.append("cue_sound")
    if body.cue_light is not None or "cue_light" in body.model_fields_set:
        seg.cue_light = body.cue_light
        changed.append("cue_light")
    if body.cue_camera is not None or "cue_camera" in body.model_fields_set:
        seg.cue_camera = body.cue_camera
        changed.append("cue_camera")

    seg.version += 1
    if re_sort:
        resort_run_of_show(db)

    if changed:
        write_audit(
            db,
            sess,
            page="run_of_show",
            action="update_segment",
            entity="run_of_show",
            entity_id=str(seg.id),
            changed_fields=changed,
        )
    db.commit()
    db.refresh(seg)
    return run_of_show_dict(seg)


@router.delete("/run-of-show/{segment_id}", status_code=204)
def delete_run_of_show_segment(
    segment_id: uuid.UUID,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    seg = db.get(RunOfShow, segment_id)
    if not seg:
        raise ApiError(404, "not_found", "Run of show segment not found.")

    # Rule: Deleting a segment sets content_pieces.run_of_show_id to null; its four cue fields are deleted with it
    db.execute(
        update(ContentPiece)
        .where(ContentPiece.run_of_show_id == segment_id)
        .values(run_of_show_id=None)
    )

    db.delete(seg)
    resort_run_of_show(db)
    write_audit(
        db,
        sess,
        page="run_of_show",
        action="delete_segment",
        entity="run_of_show",
        entity_id=str(segment_id),
        changed_fields=["deleted"],
    )
    db.commit()
    return None


# Keynote 1 Time Budget Items
@router.get("/keynote-time-items")
def list_keynote_time_items(
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    items = db.scalars(select(KeynoteTimeItem).order_by(KeynoteTimeItem.sort_order.asc())).all()
    total_minutes = sum((it.minutes for it in items), Decimal(0))
    return {
        "items": [
            {
                "id": str(it.id),
                "segment": it.segment,
                "minutes": float(it.minutes),
                "sort_order": it.sort_order,
            }
            for it in items
        ],
        "total_minutes": float(total_minutes),
    }


@router.post("/keynote-time-items", status_code=201)
def create_keynote_time_item(
    body: KeynoteTimeCreate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    item = KeynoteTimeItem(
        segment=body.segment.strip(),
        minutes=body.minutes,
        sort_order=body.sort_order,
    )
    db.add(item)
    db.flush()

    write_audit(
        db,
        sess,
        page="run_of_show",
        action="create_keynote_time_item",
        entity="keynote_time_item",
        entity_id=str(item.id),
        changed_fields=["segment", "minutes"],
    )
    db.commit()
    db.refresh(item)
    return {
        "id": str(item.id),
        "segment": item.segment,
        "minutes": float(item.minutes),
        "sort_order": item.sort_order,
    }


@router.patch("/keynote-time-items/{item_id}")
def update_keynote_time_item(
    item_id: uuid.UUID,
    body: KeynoteTimeUpdate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    item = db.get(KeynoteTimeItem, item_id)
    if not item:
        raise ApiError(404, "not_found", "Keynote time item not found.")

    changed = []
    if body.segment is not None:
        item.segment = body.segment.strip()
        changed.append("segment")
    if body.minutes is not None:
        item.minutes = body.minutes
        changed.append("minutes")
    if body.sort_order is not None:
        item.sort_order = body.sort_order
        changed.append("sort_order")

    item.version += 1
    if changed:
        write_audit(
            db,
            sess,
            page="run_of_show",
            action="update_keynote_time_item",
            entity="keynote_time_item",
            entity_id=str(item.id),
            changed_fields=changed,
        )
    db.commit()
    db.refresh(item)
    return {
        "id": str(item.id),
        "segment": item.segment,
        "minutes": float(item.minutes),
        "sort_order": item.sort_order,
    }


@router.delete("/keynote-time-items/{item_id}", status_code=204)
def delete_keynote_time_item(
    item_id: uuid.UUID,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    item = db.get(KeynoteTimeItem, item_id)
    if not item:
        raise ApiError(404, "not_found", "Keynote time item not found.")

    db.delete(item)
    write_audit(
        db,
        sess,
        page="run_of_show",
        action="delete_keynote_time_item",
        entity="keynote_time_item",
        entity_id=str(item_id),
        changed_fields=["deleted"],
    )
    db.commit()
    return None
