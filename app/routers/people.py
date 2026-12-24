"""People and divisions endpoints.

Implements rules from guide section 6:
- CRUD for /people and /divisions
- call_time is nullable and set with PATCH after creation; create requests do not require it
- POST /people/:id/arrived toggles arrived_at (server timestamp; second call clears it)
"""
from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.auth import SessionInfo, require_session
from app.db import get_db
from app.errors import ApiError
from app.models import Division, Person, PersonKind
from app.routers.hospitality import person_dict
from app.time_utils import format_time, parse_time, utcnow

router = APIRouter(tags=["people"])


class PersonCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    division_id: uuid.UUID | None = None
    role: str | None = None
    kind: PersonKind = PersonKind.BINI
    phone: str | None = None
    call_time: str | None = None  # optional at creation
    is_lead: bool = False
    is_deputy: bool = False


class PersonUpdate(BaseModel):
    name: str | None = None
    division_id: uuid.UUID | None = None
    role: str | None = None
    kind: PersonKind | None = None
    phone: str | None = None
    call_time: str | None = None
    is_lead: bool | None = None
    is_deputy: bool | None = None


class DivisionCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)


@router.get("/divisions")
def list_divisions(
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    divs = db.scalars(select(Division).order_by(Division.name.asc())).all()
    return [{"id": str(d.id), "name": d.name} for d in divs]


@router.post("/divisions", status_code=201)
def create_division(
    body: DivisionCreate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    d = Division(name=body.name.strip())
    db.add(d)
    db.flush()
    write_audit(
        db,
        sess,
        page="people",
        action="create_division",
        entity="division",
        entity_id=str(d.id),
        changed_fields=["name"],
    )
    db.commit()
    db.refresh(d)
    return {"id": str(d.id), "name": d.name}


@router.get("/people")
def list_people(
    division_id: uuid.UUID | None = None,
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    query = select(Person).order_by(Person.name.asc())
    if division_id:
        query = query.where(Person.division_id == division_id)
    people = db.scalars(query).all()
    return [person_dict(p) for p in people]


@router.post("/people", status_code=201)
def create_person(
    body: PersonCreate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    if body.division_id and not db.get(Division, body.division_id):
        raise ApiError(400, "invalid_division", "Division does not exist.")

    ct = parse_time(body.call_time) if body.call_time else None
    phone = body.phone.strip() if body.phone and body.phone.strip() else None

    p = Person(
        name=body.name.strip(),
        division_id=body.division_id,
        role=body.role,
        kind=body.kind,
        phone=phone,
        call_time=ct,
        is_lead=body.is_lead,
        is_deputy=body.is_deputy,
    )
    db.add(p)
    db.flush()

    write_audit(
        db,
        sess,
        page="people",
        action="create_person",
        entity="person",
        entity_id=str(p.id),
        changed_fields=["name", "role", "kind", "division_id"],
    )
    db.commit()
    db.refresh(p)
    return person_dict(p)


@router.patch("/people/{person_id}")
def update_person(
    person_id: uuid.UUID,
    body: PersonUpdate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    p = db.get(Person, person_id)
    if not p:
        raise ApiError(404, "not_found", "Person not found.")

    changed = []
    if body.name is not None:
        p.name = body.name.strip()
        changed.append("name")
    if body.division_id is not None or "division_id" in body.model_fields_set:
        if body.division_id and not db.get(Division, body.division_id):
            raise ApiError(400, "invalid_division", "Division does not exist.")
        p.division_id = body.division_id
        changed.append("division_id")
    if body.role is not None or "role" in body.model_fields_set:
        p.role = body.role
        changed.append("role")
    if body.kind is not None:
        p.kind = body.kind
        changed.append("kind")
    if body.phone is not None or "phone" in body.model_fields_set:
        p.phone = body.phone.strip() if body.phone and body.phone.strip() else None
        changed.append("phone")
    if body.call_time is not None or "call_time" in body.model_fields_set:
        p.call_time = parse_time(body.call_time)
        changed.append("call_time")
    if body.is_lead is not None:
        p.is_lead = body.is_lead
        changed.append("is_lead")
    if body.is_deputy is not None:
        p.is_deputy = body.is_deputy
        changed.append("is_deputy")

    p.version += 1
    if changed:
        write_audit(
            db,
            sess,
            page="people",
            action="update_person",
            entity="person",
            entity_id=str(p.id),
            changed_fields=changed,
        )
    db.commit()
    db.refresh(p)
    return person_dict(p)


@router.delete("/people/{person_id}", status_code=204)
def delete_person(
    person_id: uuid.UUID,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    p = db.get(Person, person_id)
    if not p:
        raise ApiError(404, "not_found", "Person not found.")

    db.delete(p)
    write_audit(
        db,
        sess,
        page="people",
        action="delete_person",
        entity="person",
        entity_id=str(person_id),
        changed_fields=["deleted"],
    )
    db.commit()
    return None


@router.post("/people/{person_id}/arrived")
def toggle_person_arrived(
    person_id: uuid.UUID,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    p = db.get(Person, person_id)
    if not p:
        raise ApiError(404, "not_found", "Person not found.")

    # Rule: toggles arrived_at (stamp the server time; calling again clears it)
    if p.arrived_at is None:
        p.arrived_at = utcnow()
        action = "person_arrived"
    else:
        p.arrived_at = None
        action = "person_arrival_cleared"

    p.version += 1
    write_audit(
        db,
        sess,
        page="people",
        action=action,
        entity="person",
        entity_id=str(p.id),
        changed_fields=["arrived_at"],
    )
    db.commit()
    db.refresh(p)
    return person_dict(p)
