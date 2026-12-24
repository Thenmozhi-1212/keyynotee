"""Parking management endpoints.

Implements rules from guide section 7:
- Slots, zones and two-wheeler bay stay as built
- Guest deleted from guest list frees their slot (handled on guest deletion)
- Slot code feeds {parking} placeholder in day-before message (handled in invitations)
- GET /parking, POST /parking/assign, DELETE /parking/unassign/:slot_code
"""
from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.auth import SessionInfo, get_event_settings, require_session
from app.db import get_db
from app.errors import ApiError
from app.models import Guest, ParkingSlot, Person
from app.time_utils import format_ist

router = APIRouter(prefix="/parking", tags=["parking"])


class ParkingAssignIn(BaseModel):
    slot_code: str = Field(min_length=1, max_length=20)
    owner_type: str = Field(pattern="^(guest|person)$")
    owner_id: uuid.UUID
    vehicle_no: str | None = None


@router.get("")
def get_parking(
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    ev = get_event_settings(db)
    slots = db.scalars(select(ParkingSlot).order_by(ParkingSlot.slot_code.asc())).all()

    guest_ids = [s.owner_id for s in slots if s.owner_type == "guest" and s.owner_id]
    person_ids = [s.owner_id for s in slots if s.owner_type == "person" and s.owner_id]

    guests_map = {}
    if guest_ids:
        rows = db.scalars(select(Guest).where(Guest.id.in_(guest_ids))).all()
        for g in rows:
            guests_map[g.id] = {"name": g.name, "pass_code": g.pass_code, "group": g.group.value}

    people_map = {}
    if person_ids:
        rows = db.scalars(select(Person).where(Person.id.in_(person_ids))).all()
        for p in rows:
            people_map[p.id] = {"name": p.name, "role": p.role}

    items = []
    assigned_count = 0
    for s in slots:
        owner_info = None
        if s.owner_id:
            assigned_count += 1
            if s.owner_type == "guest" and s.owner_id in guests_map:
                owner_info = guests_map[s.owner_id]
            elif s.owner_type == "person" and s.owner_id in people_map:
                owner_info = people_map[s.owner_id]

        items.append(
            {
                "id": str(s.id),
                "slot_code": s.slot_code,
                "owner_type": s.owner_type,
                "owner_id": str(s.owner_id) if s.owner_id else None,
                "vehicle_no": s.vehicle_no,
                "owner": owner_info,
                "created_at": format_ist(s.created_at),
                "updated_at": format_ist(s.updated_at),
            }
        )

    total_slots = ev.parking_total if ev.parking_total is not None else len(slots)
    return {
        "slots": items,
        "total_slots": total_slots,
        "assigned_count": assigned_count,
        "free_count": max(0, total_slots - assigned_count),
    }


@router.post("/assign")
def assign_parking(
    body: ParkingAssignIn,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    slot = db.scalar(select(ParkingSlot).where(ParkingSlot.slot_code == body.slot_code))
    if not slot:
        slot = ParkingSlot(slot_code=body.slot_code)
        db.add(slot)
    elif slot.owner_id and slot.owner_id != body.owner_id:
        raise ApiError(409, "slot_taken", f"Parking slot '{body.slot_code}' is already assigned.")

    # Free any previously assigned slot for this owner
    prev_slots = db.scalars(
        select(ParkingSlot).where(
            ParkingSlot.owner_id == body.owner_id,
            ParkingSlot.slot_code != body.slot_code,
        )
    ).all()
    for ps in prev_slots:
        ps.owner_id = None
        ps.owner_type = None
        ps.vehicle_no = None
        ps.version += 1

    slot.owner_type = body.owner_type
    slot.owner_id = body.owner_id
    slot.vehicle_no = body.vehicle_no
    slot.version += 1

    write_audit(
        db,
        sess,
        page="parking",
        action="assign_parking",
        entity="parking_slot",
        entity_id=body.slot_code,
        changed_fields=["owner_type", "owner_id", "vehicle_no"],
    )
    db.commit()
    db.refresh(slot)

    return {
        "id": str(slot.id),
        "slot_code": slot.slot_code,
        "owner_type": slot.owner_type,
        "owner_id": str(slot.owner_id),
        "vehicle_no": slot.vehicle_no,
    }


@router.delete("/unassign/{slot_code}")
def unassign_parking(
    slot_code: str,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    slot = db.scalar(select(ParkingSlot).where(ParkingSlot.slot_code == slot_code))
    if not slot:
        raise ApiError(404, "not_found", "Parking slot not found.")

    if slot.owner_id is not None:
        slot.owner_id = None
        slot.owner_type = None
        slot.vehicle_no = None
        slot.version += 1
        write_audit(
            db,
            sess,
            page="parking",
            action="unassign_parking",
            entity="parking_slot",
            entity_id=slot_code,
            changed_fields=["owner_id", "owner_type", "vehicle_no"],
        )
        db.commit()
        db.refresh(slot)

    return {
        "id": str(slot.id),
        "slot_code": slot.slot_code,
        "owner_type": None,
        "owner_id": None,
        "vehicle_no": None,
    }
