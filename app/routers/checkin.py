"""Check-in desk endpoints.

Implements rules from guide sections 6 and 7:
- GET /checkin/search?q=
  - Matches W2F-KEYNOTE|<pass_code> by stripping prefix and exact match (404 on bad prefix or missing guest)
  - Matches pass_code (exact match first), name, instagram, phone
  - Returns at most 6 guests
- POST /guests/:id/check-in
  - Rejects with 409 not_confirmed unless reply == confirmed
  - Already checked in: plain call returns existing state (idempotent); {undo: true} clears it
  - Compare-and-set updates
- PUT /guests/:id/release
  - Sets or clears release_signed_at
- POST /guests/walk-in
  - Creates confirmed guest (note "Walk-in") with new pass code and returns it for immediate check-in
"""
from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.auth import SessionInfo, get_event_settings, require_session
from app.db import get_db
from app.errors import ApiError
from app.models import Diet, Group, Guest, Reply
from app.routers.guests import generate_pass_code, guest_dict
from app.routers.settings import get_capacity_warnings
from app.time_utils import utcnow

router = APIRouter(tags=["checkin"])


class CheckInBody(BaseModel):
    undo: bool = False


class ReleaseBody(BaseModel):
    signed: bool = True
    undo: bool = False


class WalkInBody(BaseModel):
    name: str = Field(default="Walk-in Guest", min_length=1, max_length=200)
    group: Group = Group.BIZ
    role: str | None = "Walk-in"
    phone: str | None = None
    instagram: str | None = None
    diet: Diet = Diet.VEG


@router.get("/checkin/search")
def checkin_search(
    q: str = Query(..., min_length=1),
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    trimmed = q.strip()

    # Rule: A QR scan sends the decoded text W2F-KEYNOTE|<pass_code>;
    # strip prefix and look up by code. A code with the wrong prefix returns 404.
    if "|" in trimmed:
        if not trimmed.startswith("W2F-KEYNOTE|"):
            raise ApiError(404, "invalid_qr_prefix", "Invalid QR code prefix.")
        pass_code = trimmed[len("W2F-KEYNOTE|"):].strip()
        g = db.scalar(
            select(Guest).where(Guest.pass_code == pass_code, Guest.deleted_at.is_(None))
        )
        if not g:
            raise ApiError(404, "not_found", f"Guest with pass code {pass_code} not found.")
        return [guest_dict(g)]

    # Plain text search: exact pass_code match first, then name, instagram, phone
    exact_match = db.scalars(
        select(Guest).where(
            Guest.pass_code == trimmed,
            Guest.deleted_at.is_(None),
        ).limit(6)
    ).all()

    exact_ids = {g.id for g in exact_match}
    remaining_limit = max(0, 6 - len(exact_match))

    more_matches: list[Guest] = []
    if remaining_limit > 0:
        term = f"%{trimmed.lower()}%"
        more_matches = db.scalars(
            select(Guest).where(
                Guest.deleted_at.is_(None),
                Guest.id.not_in(exact_ids) if exact_ids else True,
                or_(
                    func.lower(Guest.name).like(term),
                    func.lower(Guest.instagram).like(term),
                    func.lower(Guest.phone).like(term),
                    func.lower(Guest.pass_code).like(term),
                ),
            ).limit(remaining_limit)
        ).all()

    results = list(exact_match) + list(more_matches)
    return [guest_dict(g) for g in results]


@router.post("/guests/{guest_id}/check-in")
def check_in_guest(
    guest_id: uuid.UUID,
    body: CheckInBody = CheckInBody(),
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    g = db.scalar(select(Guest).where(Guest.id == guest_id, Guest.deleted_at.is_(None)))
    if not g:
        raise ApiError(404, "not_found", "Guest not found.")

    # Rule: Reject with 409 not_confirmed unless reply is confirmed
    if g.reply != Reply.CONFIRMED:
        raise ApiError(409, "not_confirmed", "Guest reply is not confirmed.")

    # Rule: If already checked in, a plain call returns the existing state; an explicit {undo:true} clears it.
    if body.undo:
        if g.checked_in_at is not None:
            g.checked_in_at = None
            g.version += 1
            write_audit(
                db,
                sess,
                page="check-in",
                action="check_in_undo",
                entity="guest",
                entity_id=str(g.id),
                changed_fields=["checked_in_at"],
            )
            db.commit()
            db.refresh(g)
        return guest_dict(g)

    # Plain check-in call
    if g.checked_in_at is not None:
        # Idempotent: return existing state
        return guest_dict(g)

    # Compare-and-Set: stamp server time
    g.checked_in_at = utcnow()
    g.version += 1
    write_audit(
        db,
        sess,
        page="check-in",
        action="check_in",
        entity="guest",
        entity_id=str(g.id),
        changed_fields=["checked_in_at"],
    )
    db.commit()
    db.refresh(g)
    return guest_dict(g)


@router.put("/guests/{guest_id}/release")
def toggle_release(
    guest_id: uuid.UUID,
    body: ReleaseBody = ReleaseBody(),
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    g = db.scalar(select(Guest).where(Guest.id == guest_id, Guest.deleted_at.is_(None)))
    if not g:
        raise ApiError(404, "not_found", "Guest not found.")

    if body.undo or not body.signed:
        g.release_signed_at = None
        action = "release_undo"
    else:
        g.release_signed_at = utcnow()
        action = "release_sign"

    g.version += 1
    write_audit(
        db,
        sess,
        page="check-in",
        action=action,
        entity="guest",
        entity_id=str(g.id),
        changed_fields=["release_signed_at"],
    )
    db.commit()
    db.refresh(g)
    return guest_dict(g)


@router.post("/guests/walk-in", status_code=201)
def create_walk_in(
    body: WalkInBody = WalkInBody(),
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    ev = get_event_settings(db)
    pass_code = generate_pass_code(db, body.group)
    role = "Model" if body.group == Group.MOD else body.role

    phone = body.phone.strip() if body.phone and body.phone.strip() else None
    instagram = body.instagram.strip() if body.instagram and body.instagram.strip() else None

    # Rule: creates a confirmed guest (note "Walk-in") with a new pass code
    guest = Guest(
        group=body.group,
        name=body.name.strip(),
        role=role,
        phone=phone,
        instagram=instagram,
        diet=body.diet,
        reply=Reply.CONFIRMED,
        pass_code=pass_code,
        notes="Walk-in",
    )
    db.add(guest)
    db.flush()

    write_audit(
        db,
        sess,
        page="check-in",
        action="walk_in_guest",
        entity="guest",
        entity_id=str(guest.id),
        changed_fields=["name", "group", "reply", "pass_code", "notes"],
    )
    db.commit()
    db.refresh(guest)

    warnings = get_capacity_warnings(db, ev.hall_capacity)
    res = guest_dict(guest)
    if warnings:
        res["warnings"] = warnings
    return res
