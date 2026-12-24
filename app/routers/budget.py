"""Budget endpoints.

Implements rules from guide section 6:
- GET /budget returns {total_amount, lines:[...], totals:{planned, paid, left, unallocated, over_budget, per_confirmed_guest}}
- PUT /budget/total, and POST, PATCH, DELETE /budget/lines/:id
- Notes are free text and are never pre-filled
- planned and paid are nullable; null is excluded from sums
"""
from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.auth import SessionInfo, require_session
from app.db import get_db
from app.errors import ApiError
from app.models import Budget, BudgetLine, Guest, Reply
from app.time_utils import format_ist

router = APIRouter(prefix="/budget", tags=["budget"])


class BudgetTotalIn(BaseModel):
    total_amount: Decimal | None = None


class BudgetLineCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    planned: Decimal | None = None
    paid: Decimal | None = None
    note: str | None = None


class BudgetLineUpdate(BaseModel):
    name: str | None = None
    planned: Decimal | None = None
    paid: Decimal | None = None
    note: str | None = None


def compute_budget_totals(
    total_amount: Decimal | None,
    lines: list[BudgetLine],
    confirmed_guests: int,
) -> dict[str, Any]:
    planned_sum = sum((line.planned for line in lines if line.planned is not None), Decimal(0))
    paid_sum = sum((line.paid for line in lines if line.paid is not None), Decimal(0))

    left = (total_amount - paid_sum) if total_amount is not None else None
    unallocated = (total_amount - planned_sum) if total_amount is not None else None

    over_budget = None
    if total_amount is not None:
        over_budget = max(Decimal(0), paid_sum - total_amount)

    per_confirmed = Decimal(0)
    if confirmed_guests > 0 and paid_sum > 0:
        per_confirmed = round(paid_sum / Decimal(confirmed_guests), 2)

    return {
        "planned": float(planned_sum),
        "paid": float(paid_sum),
        "left": float(left) if left is not None else None,
        "unallocated": float(unallocated) if unallocated is not None else None,
        "over_budget": float(over_budget) if over_budget is not None else None,
        "per_confirmed_guest": float(per_confirmed),
    }


@router.get("")
def get_budget(
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    b = db.scalar(select(Budget).limit(1))
    total_amt = b.total_amount if b else None

    lines = db.scalars(select(BudgetLine).order_by(BudgetLine.created_at.asc())).all()

    confirmed_count = db.scalar(
        select(func.count(Guest.id)).where(
            Guest.deleted_at.is_(None),
            Guest.reply == Reply.CONFIRMED,
        )
    ) or 0

    totals = compute_budget_totals(total_amt, list(lines), confirmed_count)

    return {
        "total_amount": float(total_amt) if total_amt is not None else None,
        "lines": [
            {
                "id": str(line.id),
                "name": line.name,
                "planned": float(line.planned) if line.planned is not None else None,
                "paid": float(line.paid) if line.paid is not None else None,
                "note": line.note,
                "created_at": format_ist(line.created_at),
                "updated_at": format_ist(line.updated_at),
            }
            for line in lines
        ],
        "totals": totals,
    }


@router.put("/total")
def update_budget_total(
    body: BudgetTotalIn,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    b = db.scalar(select(Budget).limit(1))
    if not b:
        b = Budget(total_amount=body.total_amount)
        db.add(b)
    else:
        b.total_amount = body.total_amount

    write_audit(
        db,
        sess,
        page="budget",
        action="update_budget_total",
        entity="budget",
        changed_fields=["total_amount"],
    )
    db.commit()
    db.refresh(b)
    return {"total_amount": float(b.total_amount) if b.total_amount is not None else None}


@router.post("/lines", status_code=201)
def create_budget_line(
    body: BudgetLineCreate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    line = BudgetLine(
        name=body.name.strip(),
        planned=body.planned,
        paid=body.paid,
        note=body.note,  # notes are free text and never pre-filled
    )
    db.add(line)
    db.flush()

    write_audit(
        db,
        sess,
        page="budget",
        action="create_budget_line",
        entity="budget_line",
        entity_id=str(line.id),
        changed_fields=["name", "planned", "paid", "note"],
    )
    db.commit()
    db.refresh(line)
    return {
        "id": str(line.id),
        "name": line.name,
        "planned": float(line.planned) if line.planned is not None else None,
        "paid": float(line.paid) if line.paid is not None else None,
        "note": line.note,
    }


@router.patch("/lines/{line_id}")
def update_budget_line(
    line_id: uuid.UUID,
    body: BudgetLineUpdate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    line = db.get(BudgetLine, line_id)
    if not line:
        raise ApiError(404, "not_found", "Budget line not found.")

    changed = []
    if body.name is not None:
        line.name = body.name.strip()
        changed.append("name")
    if body.planned is not None or "planned" in body.model_fields_set:
        line.planned = body.planned
        changed.append("planned")
    if body.paid is not None or "paid" in body.model_fields_set:
        line.paid = body.paid
        changed.append("paid")
    if body.note is not None or "note" in body.model_fields_set:
        line.note = body.note
        changed.append("note")

    line.version += 1
    if changed:
        write_audit(
            db,
            sess,
            page="budget",
            action="update_budget_line",
            entity="budget_line",
            entity_id=str(line.id),
            changed_fields=changed,
        )
    db.commit()
    db.refresh(line)

    return {
        "id": str(line.id),
        "name": line.name,
        "planned": float(line.planned) if line.planned is not None else None,
        "paid": float(line.paid) if line.paid is not None else None,
        "note": line.note,
    }


@router.delete("/lines/{line_id}", status_code=204)
def delete_budget_line(
    line_id: uuid.UUID,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    line = db.get(BudgetLine, line_id)
    if not line:
        raise ApiError(404, "not_found", "Budget line not found.")

    db.delete(line)
    write_audit(
        db,
        sess,
        page="budget",
        action="delete_budget_line",
        entity="budget_line",
        entity_id=str(line_id),
        changed_fields=["deleted"],
    )
    db.commit()
    return None
