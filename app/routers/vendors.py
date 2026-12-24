"""Vendors and Call Sheet endpoints.

Implements rules from guide section 6:
- CRUD for /vendors
- call_time is nullable and set with PATCH after creation; create requests do not require it
- GET /call-sheet groups people by division with earliest non-null call time, and lists vendors with call times
"""
from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.auth import SessionInfo, require_session
from app.db import get_db
from app.errors import ApiError
from app.models import Division, Person, Vendor
from app.routers.hospitality import person_dict
from app.time_utils import format_ist, format_time, parse_time

router = APIRouter(tags=["vendors"])


def vendor_dict(v: Vendor) -> dict[str, Any]:
    return {
        "id": str(v.id),
        "category": v.category,
        "name": v.name,
        "contact": v.contact,
        "status": v.status,
        "quote": float(v.quote) if v.quote is not None else None,
        "call_time": format_time(v.call_time),
        "notes": v.notes,
        "created_at": format_ist(v.created_at),
        "updated_at": format_ist(v.updated_at),
        "version": v.version,
    }


class VendorCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    category: str | None = None
    contact: str | None = None
    status: str | None = "Enquiry"
    quote: Decimal | None = None
    call_time: str | None = None  # optional at creation
    notes: str | None = None


class VendorUpdate(BaseModel):
    name: str | None = None
    category: str | None = None
    contact: str | None = None
    status: str | None = None
    quote: Decimal | None = None
    call_time: str | None = None
    notes: str | None = None


@router.get("/vendors")
def list_vendors(
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    vendors = db.scalars(select(Vendor).order_by(Vendor.name.asc())).all()
    return [vendor_dict(v) for v in vendors]


@router.post("/vendors", status_code=201)
def create_vendor(
    body: VendorCreate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    ct = parse_time(body.call_time) if body.call_time else None
    v = Vendor(
        name=body.name.strip(),
        category=body.category,
        contact=body.contact,
        status=body.status,
        quote=body.quote,
        call_time=ct,
        notes=body.notes,
    )
    db.add(v)
    db.flush()

    write_audit(
        db,
        sess,
        page="vendors",
        action="create_vendor",
        entity="vendor",
        entity_id=str(v.id),
        changed_fields=["name", "category", "status"],
    )
    db.commit()
    db.refresh(v)
    return vendor_dict(v)


@router.patch("/vendors/{vendor_id}")
def update_vendor(
    vendor_id: uuid.UUID,
    body: VendorUpdate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    v = db.get(Vendor, vendor_id)
    if not v:
        raise ApiError(404, "not_found", "Vendor not found.")

    changed = []
    if body.name is not None:
        v.name = body.name.strip()
        changed.append("name")
    if body.category is not None or "category" in body.model_fields_set:
        v.category = body.category
        changed.append("category")
    if body.contact is not None or "contact" in body.model_fields_set:
        v.contact = body.contact
        changed.append("contact")
    if body.status is not None or "status" in body.model_fields_set:
        v.status = body.status
        changed.append("status")
    if body.quote is not None or "quote" in body.model_fields_set:
        v.quote = body.quote
        changed.append("quote")
    if body.call_time is not None or "call_time" in body.model_fields_set:
        v.call_time = parse_time(body.call_time)
        changed.append("call_time")
    if body.notes is not None or "notes" in body.model_fields_set:
        v.notes = body.notes
        changed.append("notes")

    v.version += 1
    if changed:
        write_audit(
            db,
            sess,
            page="vendors",
            action="update_vendor",
            entity="vendor",
            entity_id=str(v.id),
            changed_fields=changed,
        )
    db.commit()
    db.refresh(v)
    return vendor_dict(v)


@router.delete("/vendors/{vendor_id}", status_code=204)
def delete_vendor(
    vendor_id: uuid.UUID,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    v = db.get(Vendor, vendor_id)
    if not v:
        raise ApiError(404, "not_found", "Vendor not found.")

    db.delete(v)
    write_audit(
        db,
        sess,
        page="vendors",
        action="delete_vendor",
        entity="vendor",
        entity_id=str(vendor_id),
        changed_fields=["deleted"],
    )
    db.commit()
    return None


@router.get("/call-sheet")
def get_call_sheet(
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    # Rule: groups people by division with earliest non-null call time, and lists vendors with call times
    divisions = db.scalars(select(Division).order_by(Division.name.asc())).all()
    people = db.scalars(select(Person).order_by(Person.call_time.asc().nulls_last(), Person.name.asc())).all()

    div_groups: dict[uuid.UUID | None, list[Person]] = {d.id: [] for d in divisions}
    div_groups[None] = []

    for p in people:
        if p.division_id in div_groups:
            div_groups[p.division_id].append(p)
        else:
            div_groups[None].append(p)

    div_results = []
    for d in divisions:
        p_list = div_groups.get(d.id, [])
        call_times = [p.call_time for p in p_list if p.call_time is not None]
        earliest = min(call_times) if call_times else None

        div_results.append(
            {
                "division_id": str(d.id),
                "division_name": d.name,
                "earliest_call_time": format_time(earliest),
                "members": [person_dict(p) for p in p_list],
            }
        )

    # Unassigned people if any
    unassigned = div_groups.get(None, [])
    if unassigned:
        call_times = [p.call_time for p in unassigned if p.call_time is not None]
        earliest = min(call_times) if call_times else None
        div_results.append(
            {
                "division_id": None,
                "division_name": "Other",
                "earliest_call_time": format_time(earliest),
                "members": [person_dict(p) for p in unassigned],
            }
        )

    vendors = db.scalars(select(Vendor).order_by(Vendor.call_time.asc().nulls_last(), Vendor.name.asc())).all()

    return {
        "divisions": div_results,
        "vendors": [vendor_dict(v) for v in vendors],
    }
