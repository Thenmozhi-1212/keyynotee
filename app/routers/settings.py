from __future__ import annotations

from datetime import date as dt_date
from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.auth import (
    COOKIE_NAME, SessionInfo, get_event_settings, hash_password, require_session,
    verify_password,
)
from app.db import get_db
from app.errors import ApiError
from app.models import Guest, Reply

router = APIRouter(tags=["settings"])


class PasswordChangeIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=200)
    new_password: str = Field(min_length=8, max_length=200)


class EventSettingsUpdate(BaseModel):
    name: str | None = None
    date: dt_date | None = None
    event_date: dt_date | None = None
    venue: str | None = None
    hall_capacity: int | None = None
    parking_total: int | None = None
    release_date: dt_date | None = None



def get_capacity_warnings(db: Session, capacity: int | None) -> list[dict]:
    if capacity is None:
        return []
    confirmed = db.scalar(
        select(func.count(Guest.id)).where(
            Guest.deleted_at.is_(None),
            Guest.reply == Reply.CONFIRMED,
        )
    ) or 0
    if confirmed > capacity:
        return [{"code": "capacity_exceeded", "confirmed": confirmed, "capacity": capacity}]
    return []


@router.put("/settings/login-password", status_code=204)
def change_password(
    body: PasswordChangeIn,
    response: Response,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    ev = get_event_settings(db)
    if not verify_password(body.current_password, ev.login_password_hash):
        raise ApiError(
            400,
            "bad_password",
            "Current password is wrong.",
            fields={"current_password": "Wrong password."},
        )
    ev.login_password_hash = hash_password(body.new_password)
    ev.session_epoch += 1  # invalidates all active sessions immediately
    write_audit(
        db,
        sess,
        page="settings",
        action="password_change",
        entity="event_settings",
        entity_id=str(ev.id),
        changed_fields=["login_password"],
    )
    db.commit()
    response.delete_cookie(COOKIE_NAME, path="/")
    return Response(status_code=204)


@router.get("/event-settings")
def get_settings(
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    ev = get_event_settings(db)
    warnings = get_capacity_warnings(db, ev.hall_capacity)
    res = {
        "id": str(ev.id),
        "name": ev.name,
        "date": ev.event_date.isoformat() if ev.event_date else None,
        "event_date": ev.event_date.isoformat() if ev.event_date else None,
        "venue": ev.venue,
        "hall_capacity": ev.hall_capacity,
        "parking_total": ev.parking_total,
        "release_date": ev.release_date.isoformat() if ev.release_date else None,
        "sample_data": ev.sample_data,
        "water": ev.water,
        "clicker": ev.clicker,
        "monitor": ev.monitor,
        "lapel": ev.lapel,
    }
    if warnings:
        res["warnings"] = warnings
    return res


@router.put("/event-settings")
def update_settings(
    body: EventSettingsUpdate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    ev = get_event_settings(db)
    changed = []
    if body.name is not None:
        ev.name = body.name
        changed.append("name")
    new_date = body.date or body.event_date
    if new_date is not None:
        ev.event_date = new_date
        changed.append("event_date")
    if body.venue is not None:
        ev.venue = body.venue
        changed.append("venue")
    if body.hall_capacity is not None or "hall_capacity" in body.model_fields_set:
        ev.hall_capacity = body.hall_capacity
        changed.append("hall_capacity")
    if body.parking_total is not None or "parking_total" in body.model_fields_set:
        ev.parking_total = body.parking_total
        changed.append("parking_total")
    if body.release_date is not None or "release_date" in body.model_fields_set:
        ev.release_date = body.release_date
        changed.append("release_date")

    if changed:
        write_audit(
            db,
            sess,
            page="settings",
            action="update_event_settings",
            entity="event_settings",
            entity_id=str(ev.id),
            changed_fields=changed,
        )
    db.commit()
    db.refresh(ev)

    warnings = get_capacity_warnings(db, ev.hall_capacity)
    res = {
        "id": str(ev.id),
        "name": ev.name,
        "date": ev.event_date.isoformat() if ev.event_date else None,
        "event_date": ev.event_date.isoformat() if ev.event_date else None,
        "venue": ev.venue,
        "hall_capacity": ev.hall_capacity,
        "parking_total": ev.parking_total,
        "release_date": ev.release_date.isoformat() if ev.release_date else None,
        "sample_data": ev.sample_data,
        "water": ev.water,
        "clicker": ev.clicker,
        "monitor": ev.monitor,
        "lapel": ev.lapel,
    }
    if warnings:
        res["warnings"] = warnings
    return res
