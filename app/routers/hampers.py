"""Hampers endpoints.

Implements rules from guide section 7:
- GET /hampers: returns kits with ordered, received, packed (editable), and computed need, issued, stock
  - CRITICAL: influencer kit = groups inf and mod, other kits map 1-to-1. No model kit.
- PATCH /hampers/kits/:code: updates ordered, received, packed (non-negative integers, default 0)
- GET /hampers/components: returns each component with computed need (confirmed guests in groups * qty_per_person) and got
- PATCH /hampers/components/:id
- GET /hampers/issue-desk: ?q=&filter=all|not_issued&page=&per_page=10, server-paginated at 10/page
- POST /guests/:id/hamper: requires checked in; stores kit, time, issuing session. Second issue returns existing record.
- DELETE /guests/:id/hamper: undoes hamper issue
"""
from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.auth import SessionInfo, require_session
from app.db import get_db
from app.errors import ApiError
from app.models import Group, Guest, HamperComponent, HamperKit, Reply
from app.routers.guests import guest_dict
from app.time_utils import format_ist, utcnow

router = APIRouter(tags=["hampers"])


def group_to_kit(group: Group) -> str:
    # Rule: Influencer kit = groups inf and mod, other kits map 1-to-1. No model kit.
    if group in (Group.INF, Group.MOD):
        return "inf"
    return group.value


class KitUpdateIn(BaseModel):
    ordered: int | None = Field(default=None, ge=0)
    received: int | None = Field(default=None, ge=0)
    packed: int | None = Field(default=None, ge=0)


class ComponentUpdateIn(BaseModel):
    name: str | None = None
    used_for: str | None = None
    groups: list[str] | None = None
    qty_per_person: int | None = Field(default=None, ge=1)
    got: int | None = Field(default=None, ge=0)


class ComponentCreateIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    used_for: str | None = None
    groups: list[str] = Field(default_factory=list)
    qty_per_person: int = Field(default=1, ge=1)
    got: int = Field(default=0, ge=0)


@router.get("/hampers")
def list_hampers(
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    kits = db.scalars(select(HamperKit).order_by(HamperKit.code.asc())).all()

    # Confirmed guests count by group
    confirmed_counts: dict[str, int] = {
        g.value: 0 for g in Group
    }
    counts = db.execute(
        select(Guest.group, func.count(Guest.id))
        .where(Guest.deleted_at.is_(None), Guest.reply == Reply.CONFIRMED)
        .group_by(Guest.group)
    ).all()
    for grp, cnt in counts:
        grp_val = grp.value if hasattr(grp, "value") else str(grp)
        confirmed_counts[grp_val] = cnt

    # Issued hampers count by kit
    issued_counts: dict[str, int] = {}
    issued_rows = db.execute(
        select(Guest.hamper_kit, func.count(Guest.id))
        .where(Guest.deleted_at.is_(None), Guest.hamper_kit.is_not(None))
        .group_by(Guest.hamper_kit)
    ).all()
    for kit_code, cnt in issued_rows:
        if kit_code:
            issued_counts[kit_code] = cnt

    items = []
    for k in kits:
        # Rule: need counts confirmed guests whose group maps to the kit
        # influencer kit = groups inf and mod
        if k.code == "inf":
            need = confirmed_counts.get("inf", 0) + confirmed_counts.get("mod", 0)
        else:
            need = confirmed_counts.get(k.code, 0)

        issued = issued_counts.get(k.code, 0)
        stock = max(0, k.packed - issued)

        items.append(
            {
                "id": str(k.id),
                "code": k.code,
                "label": k.label,
                "ordered": k.ordered,
                "received": k.received,
                "packed": k.packed,
                "need": need,
                "issued": issued,
                "stock": stock,
            }
        )

    return items


@router.patch("/hampers/kits/{code}")
def update_hamper_kit(
    code: str,
    body: KitUpdateIn,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    kit = db.scalar(select(HamperKit).where(HamperKit.code == code))
    if not kit:
        raise ApiError(404, "not_found", f"Hamper kit '{code}' not found.")

    changed = []
    if body.ordered is not None:
        kit.ordered = body.ordered
        changed.append("ordered")
    if body.received is not None:
        kit.received = body.received
        changed.append("received")
    if body.packed is not None:
        kit.packed = body.packed
        changed.append("packed")

    kit.version += 1
    if changed:
        write_audit(
            db,
            sess,
            page="hampers",
            action="update_hamper_kit",
            entity="hamper_kit",
            entity_id=code,
            changed_fields=changed,
        )
    db.commit()
    db.refresh(kit)

    # Compute need & issued
    if code == "inf":
        need = db.scalar(
            select(func.count(Guest.id)).where(
                Guest.deleted_at.is_(None),
                Guest.reply == Reply.CONFIRMED,
                Guest.group.in_([Group.INF, Group.MOD]),
            )
        ) or 0
    else:
        grp = Group(code) if code in [g.value for g in Group] else None
        need = (
            db.scalar(
                select(func.count(Guest.id)).where(
                    Guest.deleted_at.is_(None),
                    Guest.reply == Reply.CONFIRMED,
                    Guest.group == grp,
                )
            )
            or 0
        ) if grp else 0

    issued = db.scalar(
        select(func.count(Guest.id)).where(
            Guest.deleted_at.is_(None),
            Guest.hamper_kit == code,
        )
    ) or 0

    return {
        "id": str(kit.id),
        "code": kit.code,
        "label": kit.label,
        "ordered": kit.ordered,
        "received": kit.received,
        "packed": kit.packed,
        "need": need,
        "issued": issued,
        "stock": max(0, kit.packed - issued),
    }


@router.get("/hampers/components")
def list_components(
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    comps = db.scalars(select(HamperComponent).order_by(HamperComponent.created_at.asc())).all()

    # Confirmed counts by group
    confirmed_counts: dict[str, int] = {}
    counts = db.execute(
        select(Guest.group, func.count(Guest.id))
        .where(Guest.deleted_at.is_(None), Guest.reply == Reply.CONFIRMED)
        .group_by(Guest.group)
    ).all()
    for grp, cnt in counts:
        grp_val = grp.value if hasattr(grp, "value") else str(grp)
        confirmed_counts[grp_val] = cnt

    items = []
    for c in comps:
        # need: confirmed guests in its groups * qty_per_person
        target_guests = sum(confirmed_counts.get(g, 0) for g in (c.groups or []))
        need = target_guests * c.qty_per_person

        items.append(
            {
                "id": str(c.id),
                "name": c.name,
                "used_for": c.used_for,
                "groups": c.groups,
                "qty_per_person": c.qty_per_person,
                "got": c.got,
                "need": need,
            }
        )
    return items


@router.post("/hampers/components", status_code=201)
def create_component(
    body: ComponentCreateIn,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    comp = HamperComponent(
        name=body.name.strip(),
        used_for=body.used_for,
        groups=body.groups,
        qty_per_person=body.qty_per_person,
        got=body.got,
    )
    db.add(comp)
    db.flush()

    write_audit(
        db,
        sess,
        page="hampers",
        action="create_hamper_component",
        entity="hamper_component",
        entity_id=str(comp.id),
        changed_fields=["name", "groups", "qty_per_person", "got"],
    )
    db.commit()
    db.refresh(comp)
    return {
        "id": str(comp.id),
        "name": comp.name,
        "used_for": comp.used_for,
        "groups": comp.groups,
        "qty_per_person": comp.qty_per_person,
        "got": comp.got,
        "need": 0,
    }


@router.patch("/hampers/components/{component_id}")
def update_component(
    component_id: uuid.UUID,
    body: ComponentUpdateIn,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    comp = db.get(HamperComponent, component_id)
    if not comp:
        raise ApiError(404, "not_found", "Hamper component not found.")

    changed = []
    if body.name is not None:
        comp.name = body.name.strip()
        changed.append("name")
    if body.used_for is not None or "used_for" in body.model_fields_set:
        comp.used_for = body.used_for
        changed.append("used_for")
    if body.groups is not None:
        comp.groups = body.groups
        changed.append("groups")
    if body.qty_per_person is not None:
        comp.qty_per_person = body.qty_per_person
        changed.append("qty_per_person")
    if body.got is not None:
        comp.got = body.got
        changed.append("got")

    comp.version += 1
    if changed:
        write_audit(
            db,
            sess,
            page="hampers",
            action="update_hamper_component",
            entity="hamper_component",
            entity_id=str(comp.id),
            changed_fields=changed,
        )
    db.commit()
    db.refresh(comp)

    # Compute need
    counts = db.execute(
        select(Guest.group, func.count(Guest.id))
        .where(Guest.deleted_at.is_(None), Guest.reply == Reply.CONFIRMED)
        .group_by(Guest.group)
    ).all()
    confirmed_counts = {
        (grp.value if hasattr(grp, "value") else str(grp)): cnt for grp, cnt in counts
    }
    target_guests = sum(confirmed_counts.get(g, 0) for g in (comp.groups or []))

    return {
        "id": str(comp.id),
        "name": comp.name,
        "used_for": comp.used_for,
        "groups": comp.groups,
        "qty_per_person": comp.qty_per_person,
        "got": comp.got,
        "need": target_guests * comp.qty_per_person,
    }


@router.get("/hampers/issue-desk")
def issue_desk(
    q: str | None = None,
    filter: str = Query(default="all", pattern="^(all|not_issued)$"),

    page: int = Query(default=1, ge=1),
    per_page: int = Query(default=10, ge=1, le=500),
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    # Rule: Server-paginated at ten per page, plus total so client can show "x to y of n"
    query = select(Guest).where(Guest.deleted_at.is_(None))

    if filter == "not_issued":
        query = query.where(Guest.hamper_kit.is_(None))

    if q and q.strip():
        term = f"%{q.strip().lower()}%"
        query = query.where(
            or_(
                func.lower(Guest.name).like(term),
                func.lower(Guest.pass_code).like(term),
                func.lower(Guest.phone).like(term),
            )
        )

    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    guests = db.scalars(
        query.order_by(Guest.created_at.asc())
        .offset((page - 1) * per_page)
        .limit(per_page)
    ).all()

    items = []
    for g in guests:
        kit_to_receive = group_to_kit(g.group)
        items.append(
            {
                "id": str(g.id),
                "name": g.name,
                "group": g.group.value,
                "pass_code": g.pass_code,
                "checked_in_at": format_ist(g.checked_in_at),
                "kit": kit_to_receive,
                "hamper": {
                    "kit": g.hamper_kit,
                    "issued_at": format_ist(g.hamper_issued_at),
                    "by": g.hamper_by,
                }
                if g.hamper_kit
                else None,
            }
        )

    return {
        "items": items,
        "page": page,
        "per_page": per_page,
        "total": total,
    }


@router.post("/guests/{guest_id}/hamper")
def issue_hamper(
    guest_id: uuid.UUID,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    g = db.scalar(select(Guest).where(Guest.id == guest_id, Guest.deleted_at.is_(None)))
    if not g:
        raise ApiError(404, "not_found", "Guest not found.")

    # Rule: requires checked in
    if g.checked_in_at is None:
        raise ApiError(409, "not_checked_in", "Guest must be checked in to receive a hamper.")

    # Rule: A second issue for the same guest returns the existing record (idempotent)
    if g.hamper_kit is not None:
        return guest_dict(g)

    kit_code = group_to_kit(g.group)
    g.hamper_kit = kit_code
    g.hamper_issued_at = utcnow()
    g.hamper_by = sess.device or "Desk"
    g.version += 1

    write_audit(
        db,
        sess,
        page="hampers",
        action="issue_hamper",
        entity="guest",
        entity_id=str(g.id),
        changed_fields=["hamper_kit", "hamper_issued_at", "hamper_by"],
    )
    db.commit()
    db.refresh(g)
    return guest_dict(g)


@router.delete("/guests/{guest_id}/hamper")
def undo_hamper(
    guest_id: uuid.UUID,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    g = db.scalar(select(Guest).where(Guest.id == guest_id, Guest.deleted_at.is_(None)))
    if not g:
        raise ApiError(404, "not_found", "Guest not found.")

    if g.hamper_kit is not None:
        g.hamper_kit = None
        g.hamper_issued_at = None
        g.hamper_by = None
        g.version += 1

        write_audit(
            db,
            sess,
            page="hampers",
            action="undo_hamper",
            entity="guest",
            entity_id=str(g.id),
            changed_fields=["hamper_kit", "hamper_issued_at", "hamper_by"],
        )
        db.commit()
        db.refresh(g)

    return guest_dict(g)
