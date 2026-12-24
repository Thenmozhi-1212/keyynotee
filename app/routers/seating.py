"""Seating layout and seat assignment endpoints.

Implements rules from guide sections 6 and 7:
- Seating layout validation:
  - Each row has non-empty unique label
  - seats between 0 and 60
  - gaps as integers between 1 and seats - 1
  - Blank layout (items: []) is valid and starting state
- Saving layout frees invalid seats and returns {items, freed: n}
- Server rules for seat assignment (PUT /guests/:id/seat):
  - confirmed (409 not_confirmed)
  - checked in (409 not_checked_in)
  - release signed (409 release_missing)
  - seat exists in layout (409 no_such_seat)
  - seat not taken by another guest (409 seat_taken)
- Moving guest with seat is supported
- Idempotent seat assignment returns existing state
"""
from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.auth import SessionInfo, get_event_settings, require_session
from app.db import get_db
from app.errors import ApiError
from app.models import EventSettings, Guest, Reply, SeatingLayout
from app.routers.guests import guest_dict

router = APIRouter(tags=["seating"])


def validate_layout_items(items: list[Any]) -> tuple[bool, str | None]:
    if not isinstance(items, list):
        return False, "Items must be an array."
    seen_labels = set()
    for idx, item in enumerate(items):
        if not isinstance(item, dict):
            return False, f"Item at index {idx} must be an object."
        # If item has 'seats' or type == 'row'
        if "seats" in item or item.get("type") == "row":
            label = item.get("label")
            if not label or not str(label).strip():
                return False, f"Row at index {idx} must have a non-empty unique label."
            label_str = str(label).strip()
            if label_str in seen_labels:
                return False, f"Duplicate row label '{label_str}'."
            seen_labels.add(label_str)

            seats = item.get("seats")
            if not isinstance(seats, int) or seats < 0 or seats > 60:
                return False, f"Row '{label_str}' seats must be an integer between 0 and 60."

            gaps = item.get("gaps", [])
            if not isinstance(gaps, list):
                return False, f"Row '{label_str}' gaps must be a list."
            for gap in gaps:
                if not isinstance(gap, int) or gap < 1 or (seats > 0 and gap >= seats):
                    return (
                        False,
                        f"Row '{label_str}' gap {gap} must be an integer between 1 and seats minus one ({seats - 1}).",
                    )
        elif item.get("door") or item.get("type") == "door":
            kind = item.get("kind")
            if kind and kind not in ("entry", "exit"):
                return False, "Door kind must be 'entry' or 'exit'."
    return True, None


def compute_valid_seats(items: list[Any]) -> set[str]:
    valid = set()
    for item in items:
        if isinstance(item, dict) and ("seats" in item or item.get("type") == "row"):
            label = str(item.get("label", "")).strip()
            num_seats = item.get("seats", 0)
            for i in range(1, num_seats + 1):
                valid.add(f"{label}{i}")
                valid.add(f"{label}{i:02d}")
    return valid


class LayoutIn(BaseModel):
    items: list[dict[str, Any]] = Field(default_factory=list)


class SeatAssignIn(BaseModel):
    seat_id: str = Field(min_length=1, max_length=20)


@router.get("/seating/layout")
def get_layout(
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    layout = db.scalar(select(SeatingLayout).limit(1))
    items = layout.items if layout and layout.items else []
    return {"items": items}


@router.put("/seating/layout")
def save_layout(
    body: LayoutIn,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    is_valid, err_msg = validate_layout_items(body.items)
    if not is_valid:
        raise ApiError(400, "invalid_layout", err_msg or "Invalid seating layout.")

    layout = db.scalar(select(SeatingLayout).limit(1))
    if not layout:
        layout = SeatingLayout(items=body.items)
        db.add(layout)
    else:
        layout.items = body.items

    valid_seats = compute_valid_seats(body.items)

    # Rule: For every guest whose seat_id is no longer valid, set it to null and return {freed: n}
    guests_with_seats = db.scalars(
        select(Guest).where(Guest.deleted_at.is_(None), Guest.seat_id.is_not(None))
    ).all()

    freed = 0
    for g in guests_with_seats:
        if g.seat_id not in valid_seats:
            g.seat_id = None
            g.version += 1
            freed += 1

    write_audit(
        db,
        sess,
        page="seating",
        action="save_seating_layout",
        entity="seating_layout",
        entity_id=str(layout.id),
        changed_fields=["items"],
    )
    db.commit()

    return {"items": layout.items, "freed": freed}


@router.get("/seating/summary")
def get_seating_summary(
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    layout = db.scalar(select(SeatingLayout).limit(1))
    items = layout.items if layout and layout.items else []

    total_seats = 0
    for it in items:
        if isinstance(it, dict) and ("seats" in it or it.get("type") == "row"):
            total_seats += it.get("seats", 0)

    ev = get_event_settings(db)

    seated_count = db.scalar(
        select(func.count(Guest.id)).where(
            Guest.deleted_at.is_(None),
            Guest.seat_id.is_not(None),
        )
    ) or 0

    # Rule: waiting-for-seat list (confirmed, checked in, released, no seat)
    waiting_guests = db.scalars(
        select(Guest).where(
            Guest.deleted_at.is_(None),
            Guest.reply == Reply.CONFIRMED,
            Guest.checked_in_at.is_not(None),
            Guest.release_signed_at.is_not(None),
            Guest.seat_id.is_(None),
        ).order_by(Guest.checked_in_at.asc())
    ).all()

    return {
        "seats_in_layout": total_seats,
        "hall_capacity": ev.hall_capacity,
        "seated_count": seated_count,
        "waiting_for_seat": [guest_dict(g) for g in waiting_guests],
    }


@router.put("/guests/{guest_id}/seat")
def assign_seat(
    guest_id: uuid.UUID,
    body: SeatAssignIn,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    g = db.scalar(select(Guest).where(Guest.id == guest_id, Guest.deleted_at.is_(None)))
    if not g:
        raise ApiError(404, "not_found", "Guest not found.")

    # Idempotent: if already has this exact seat, return existing state
    if g.seat_id == body.seat_id:
        return guest_dict(g)

    # Server Gate 1: guest reply is confirmed
    if g.reply != Reply.CONFIRMED:
        raise ApiError(409, "not_confirmed", "Guest is not confirmed.")

    # Server Gate 2: checked_in_at is set
    if g.checked_in_at is None:
        raise ApiError(409, "not_checked_in", "Guest is not checked in.")

    # Server Gate 3: release_signed_at is set
    if g.release_signed_at is None:
        raise ApiError(409, "release_missing", "Recording release has not been signed.")

    # Server Gate 4: seat id exists in the layout
    layout = db.scalar(select(SeatingLayout).limit(1))
    valid_seats = compute_valid_seats(layout.items if layout and layout.items else [])
    if body.seat_id not in valid_seats:
        raise ApiError(409, "no_such_seat", f"Seat '{body.seat_id}' does not exist in layout.")

    # Server Gate 5: no other guest holds it (Compare-and-Set)
    conflict = db.scalar(
        select(Guest).where(
            Guest.deleted_at.is_(None),
            Guest.seat_id == body.seat_id,
            Guest.id != g.id,
        )
    )
    if conflict:
        raise ApiError(409, "seat_taken", f"Seat '{body.seat_id}' is already taken.")

    g.seat_id = body.seat_id
    g.version += 1

    write_audit(
        db,
        sess,
        page="seating",
        action="assign_seat",
        entity="guest",
        entity_id=str(g.id),
        changed_fields=["seat_id"],
    )
    db.commit()
    db.refresh(g)
    return guest_dict(g)


@router.delete("/guests/{guest_id}/seat")
def clear_seat(
    guest_id: uuid.UUID,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    g = db.scalar(select(Guest).where(Guest.id == guest_id, Guest.deleted_at.is_(None)))
    if not g:
        raise ApiError(404, "not_found", "Guest not found.")

    if g.seat_id is not None:
        g.seat_id = None
        g.version += 1
        write_audit(
            db,
            sess,
            page="seating",
            action="clear_seat",
            entity="guest",
            entity_id=str(g.id),
            changed_fields=["seat_id"],
        )
        db.commit()
        db.refresh(g)

    return guest_dict(g)
