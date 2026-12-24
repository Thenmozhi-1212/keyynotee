"""Hospitality endpoints.

Implements rules from guide sections 6 and 7:
- POST /guests/:id/snack: toggles snack_at and requires checked_in_at
- POST /people/:id/meal: toggles meal_at
- GET /hospitality/summary:
  - snacks served
  - snacks not served (checked in but no snack yet)
  - crew meals
  - order-for: (confirmed guests + total people) * 1.1, rounded up
"""
from __future__ import annotations

import math
import uuid
from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.auth import SessionInfo, require_session
from app.db import get_db
from app.errors import ApiError
from app.models import Guest, Person, Reply
from app.routers.guests import guest_dict
from app.time_utils import format_ist, format_time, utcnow

router = APIRouter(tags=["hospitality"])


def person_dict(p: Person) -> dict[str, Any]:
    return {
        "id": str(p.id),
        "division_id": str(p.division_id) if p.division_id else None,
        "name": p.name,
        "role": p.role,
        "kind": p.kind.value,
        "phone": p.phone,
        "call_time": format_time(p.call_time),
        "is_lead": p.is_lead,
        "is_deputy": p.is_deputy,
        "arrived_at": format_ist(p.arrived_at),
        "meal_at": format_ist(p.meal_at),
        "created_at": format_ist(p.created_at),
        "updated_at": format_ist(p.updated_at),
        "version": p.version,
    }


@router.post("/guests/{guest_id}/snack")
def toggle_guest_snack(
    guest_id: uuid.UUID,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    g = db.scalar(select(Guest).where(Guest.id == guest_id, Guest.deleted_at.is_(None)))
    if not g:
        raise ApiError(404, "not_found", "Guest not found.")

    # Rule: Requires checked_in_at
    if g.checked_in_at is None:
        raise ApiError(409, "not_checked_in", "Guest must be checked in to receive a snack.")

    # Toggle snack_at
    if g.snack_at is None:
        g.snack_at = utcnow()
        action = "snack_served"
    else:
        g.snack_at = None
        action = "snack_cancelled"

    g.version += 1
    write_audit(
        db,
        sess,
        page="hospitality",
        action=action,
        entity="guest",
        entity_id=str(g.id),
        changed_fields=["snack_at"],
    )
    db.commit()
    db.refresh(g)
    return guest_dict(g)


@router.post("/people/{person_id}/meal")
def toggle_person_meal(
    person_id: uuid.UUID,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    p = db.get(Person, person_id)
    if not p:
        raise ApiError(404, "not_found", "Person not found.")

    # Toggle meal_at
    if p.meal_at is None:
        p.meal_at = utcnow()
        action = "meal_served"
    else:
        p.meal_at = None
        action = "meal_cancelled"

    p.version += 1
    write_audit(
        db,
        sess,
        page="hospitality",
        action=action,
        entity="person",
        entity_id=str(p.id),
        changed_fields=["meal_at"],
    )
    db.commit()
    db.refresh(p)
    return person_dict(p)


@router.get("/hospitality/summary")
def hospitality_summary(
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    # Snacks served: non-deleted guests with snack_at is not null
    snacks_served = db.scalar(
        select(func.count(Guest.id)).where(
            Guest.deleted_at.is_(None),
            Guest.snack_at.is_not(None),
        )
    ) or 0

    # Snacks not served: non-deleted checked-in guests with snack_at is null
    snacks_not_served = db.scalar(
        select(func.count(Guest.id)).where(
            Guest.deleted_at.is_(None),
            Guest.checked_in_at.is_not(None),
            Guest.snack_at.is_(None),
        )
    ) or 0

    # Crew meals: people with meal_at is not null
    crew_meals = db.scalar(
        select(func.count(Person.id)).where(Person.meal_at.is_not(None))
    ) or 0

    # Confirmed guests count
    confirmed_guests = db.scalar(
        select(func.count(Guest.id)).where(
            Guest.deleted_at.is_(None),
            Guest.reply == Reply.CONFIRMED,
        )
    ) or 0

    # Total people count
    total_people = db.scalar(select(func.count(Person.id))) or 0

    # Order-for: confirmed guests plus people, plus ten percent rounded up
    base = confirmed_guests + total_people
    order_for = math.ceil(base * 1.1)

    return {
        "snacks_served": snacks_served,
        "snacks_not_served": snacks_not_served,
        "crew_meals": crew_meals,
        "confirmed_guests": confirmed_guests,
        "total_people": total_people,
        "order_for": order_for,
    }
