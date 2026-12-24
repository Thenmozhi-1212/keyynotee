"""Guests and passes endpoints.

Implements rules from guide sections 5 and 9:
- Pass code generation: W2F-<GROUP>-<nnn>, unique across all guests including deleted ones
- Group 'mod' forces role = 'Model'
- Empty strings for phone and instagram stored as null
- Setting reply to anything but confirmed clears seat_id
- Soft delete (deleted_at), frees seat and parking slot
- PDF pass download: allowed only when reply == 'confirmed' (409 not_confirmed otherwise)
- Warnings included when confirmed > hall_capacity (HTTP 200)
"""
from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, Header, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.auth import SessionInfo, get_event_settings, require_session
from app.db import get_db
from app.errors import ApiError
from app.models import Diet, Group, Guest, ParkingSlot, Reply
from app.pdf import generate_pass_pdf
from app.routers.settings import get_capacity_warnings
from app.time_utils import format_ist, utcnow

router = APIRouter(prefix="/guests", tags=["guests"])


def guest_dict(g: Guest) -> dict[str, Any]:
    return {
        "id": str(g.id),
        "group": g.group.value,
        "name": g.name,
        "role": g.role,
        "phone": g.phone,
        "instagram": g.instagram,
        "followers": g.followers,
        "diet": g.diet.value,
        "reply": g.reply.value,
        "pass_code": g.pass_code,
        "seat_id": g.seat_id,
        "release_signed_at": format_ist(g.release_signed_at),
        "checked_in_at": format_ist(g.checked_in_at),
        "snack_at": format_ist(g.snack_at),
        "hamper": {
            "kit": g.hamper_kit,
            "issued_at": format_ist(g.hamper_issued_at),
            "by": g.hamper_by,
        } if g.hamper_kit else None,
        "notes": g.notes,
        "vehicle_type": g.vehicle_type,
        "vehicle_no": g.vehicle_no,
        "created_at": format_ist(g.created_at),
        "updated_at": format_ist(g.updated_at),
        "version": g.version,
    }


def generate_pass_code(db: Session, group: Group) -> str:
    prefix = f"W2F-{group.value.upper()}-"
    # Unique across all guests INCLUDING deleted ones (no deleted_at filter)
    codes = db.scalars(
        select(Guest.pass_code).where(Guest.pass_code.like(f"{prefix}%"))
    ).all()
    max_num = 0
    for code in codes:
        suffix = code[len(prefix):]
        try:
            num = int(suffix)
            if num > max_num:
                max_num = num
        except ValueError:
            pass
    return f"{prefix}{max_num + 1:03d}"


class GuestCreateIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    group: Group
    role: str | None = None
    phone: str | None = None
    instagram: str | None = None
    followers: int | None = None
    diet: Diet = Diet.VEG
    reply: Reply = Reply.PENDING
    notes: str | None = None
    vehicle_type: str | None = None
    vehicle_no: str | None = None


class GuestUpdateIn(BaseModel):
    name: str | None = None
    group: Group | None = None
    role: str | None = None
    phone: str | None = None
    instagram: str | None = None
    followers: int | None = None
    diet: Diet | None = None
    reply: Reply | None = None
    notes: str | None = None
    vehicle_type: str | None = None
    vehicle_no: str | None = None
    release: bool | None = None


@router.get("")
def list_guests(
    group: Group | None = None,
    reply: Reply | None = None,
    q: str | None = None,
    page: int = Query(default=1, ge=1),
    per_page: int = Query(default=25, ge=1, le=500),
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    ev = get_event_settings(db)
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
    items = db.scalars(
        query.order_by(Guest.created_at.asc())
        .offset((page - 1) * per_page)
        .limit(per_page)
    ).all()

    warnings = get_capacity_warnings(db, ev.hall_capacity)
    res = {
        "items": [guest_dict(g) for g in items],
        "page": page,
        "per_page": per_page,
        "total": total,
    }
    if warnings:
        res["warnings"] = warnings
    return res


@router.post("", status_code=201)
def create_guest(
    body: GuestCreateIn,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    ev = get_event_settings(db)
    # Rule: For group mod, force role = "Model"
    role = "Model" if body.group == Group.MOD else body.role

    # Rule: Empty strings for phone and instagram are stored as null
    phone = body.phone.strip() if body.phone and body.phone.strip() else None
    instagram = body.instagram.strip() if body.instagram and body.instagram.strip() else None

    pass_code = generate_pass_code(db, body.group)

    guest = Guest(
        group=body.group,
        name=body.name.strip(),
        role=role,
        phone=phone,
        instagram=instagram,
        followers=body.followers,
        diet=body.diet,
        reply=body.reply,
        pass_code=pass_code,
        notes=body.notes,
        vehicle_type=body.vehicle_type,
        vehicle_no=body.vehicle_no,
    )
    db.add(guest)
    db.flush()

    write_audit(
        db,
        sess,
        page="guests",
        action="create_guest",
        entity="guest",
        entity_id=str(guest.id),
        changed_fields=["name", "group", "role", "reply", "diet", "pass_code"],
    )
    db.commit()
    db.refresh(guest)

    warnings = get_capacity_warnings(db, ev.hall_capacity)
    res = guest_dict(guest)
    if warnings:
        res["warnings"] = warnings
    return res


@router.get("/{guest_id}")
def get_guest(
    guest_id: uuid.UUID,
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    g = db.scalar(select(Guest).where(Guest.id == guest_id, Guest.deleted_at.is_(None)))
    if not g:
        raise ApiError(404, "not_found", "Guest not found.")
    return guest_dict(g)


@router.patch("/{guest_id}")
def update_guest(
    guest_id: uuid.UUID,
    body: GuestUpdateIn,
    if_match: str | None = Header(default=None),
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    ev = get_event_settings(db)
    g = db.scalar(select(Guest).where(Guest.id == guest_id, Guest.deleted_at.is_(None)))
    if not g:
        raise ApiError(404, "not_found", "Guest not found.")

    if if_match is not None:
        if if_match != str(g.version) and if_match != (format_ist(g.updated_at) or ""):
            raise ApiError(412, "precondition_failed", "Resource has been modified. Refresh and retry.")

    changed: list[str] = []
    if body.name is not None:
        g.name = body.name.strip()
        changed.append("name")
    if body.group is not None:
        g.group = body.group
        if body.group == Group.MOD:
            g.role = "Model"
        changed.append("group")
    if body.role is not None and g.group != Group.MOD:
        g.role = body.role
        changed.append("role")
    if body.phone is not None or "phone" in body.model_fields_set:
        g.phone = body.phone.strip() if body.phone and body.phone.strip() else None
        changed.append("phone")
    if body.instagram is not None or "instagram" in body.model_fields_set:
        g.instagram = body.instagram.strip() if body.instagram and body.instagram.strip() else None
        changed.append("instagram")
    if body.followers is not None or "followers" in body.model_fields_set:
        g.followers = body.followers
        changed.append("followers")
    if body.diet is not None:
        g.diet = body.diet
        changed.append("diet")
    if body.reply is not None:
        g.reply = body.reply
        # Rule: Setting reply to anything but confirmed clears seat_id
        if body.reply != Reply.CONFIRMED:
            g.seat_id = None
            changed.append("seat_id")
        changed.append("reply")
    if body.notes is not None or "notes" in body.model_fields_set:
        g.notes = body.notes
        changed.append("notes")
    if body.vehicle_type is not None or "vehicle_type" in body.model_fields_set:
        g.vehicle_type = body.vehicle_type
        changed.append("vehicle_type")
    if body.vehicle_no is not None or "vehicle_no" in body.model_fields_set:
        g.vehicle_no = body.vehicle_no
        changed.append("vehicle_no")
    if body.release is not None:
        g.release_signed_at = utcnow() if body.release else None
        changed.append("release_signed_at")

    g.version += 1
    if changed:
        write_audit(
            db,
            sess,
            page="guests",
            action="update_guest",
            entity="guest",
            entity_id=str(g.id),
            changed_fields=changed,
        )

    db.commit()
    db.refresh(g)

    warnings = get_capacity_warnings(db, ev.hall_capacity)
    res = guest_dict(g)
    if warnings:
        res["warnings"] = warnings
    return res


@router.delete("/{guest_id}", status_code=204)
def delete_guest(
    guest_id: uuid.UUID,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    g = db.scalar(select(Guest).where(Guest.id == guest_id, Guest.deleted_at.is_(None)))
    if not g:
        raise ApiError(404, "not_found", "Guest not found.")

    g.deleted_at = utcnow()
    g.seat_id = None

    # Rule: A guest deleted from the guest list frees their slot
    db.execute(
        update(ParkingSlot)
        .where(ParkingSlot.owner_id == g.id)
        .values(owner_id=None, owner_type=None, vehicle_no=None)
    )

    write_audit(
        db,
        sess,
        page="guests",
        action="delete_guest",
        entity="guest",
        entity_id=str(g.id),
        changed_fields=["deleted_at", "seat_id"],
    )
    db.commit()
    return Response(status_code=204)


@router.get("/{guest_id}/pass.pdf")
def get_guest_pass_pdf(
    guest_id: uuid.UUID,
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    ev = get_event_settings(db)
    g = db.scalar(select(Guest).where(Guest.id == guest_id, Guest.deleted_at.is_(None)))
    if not g:
        raise ApiError(404, "not_found", "Guest not found.")

    # Rule: Allowed only when reply is confirmed (409 otherwise)
    if g.reply != Reply.CONFIRMED:
        raise ApiError(
            409,
            "not_confirmed",
            "Pass is available only for confirmed guests.",
        )

    slot_code = db.scalar(
        select(ParkingSlot.slot_code).where(ParkingSlot.owner_id == g.id)
    )

    date_str = ev.event_date.strftime("%d %B %Y") if ev.event_date else "14 November 2026"
    pdf_bytes = generate_pass_pdf(
        pass_code=g.pass_code,
        guest_name=g.name,
        group=g.group.value,
        event_name=ev.name,
        event_date=date_str,
        venue=ev.venue or "Broadway Cinemas, Coimbatore",
        parking_slot=slot_code,
    )

    filename = f"pass-{g.pass_code}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
