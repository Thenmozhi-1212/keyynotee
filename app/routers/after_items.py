"""After the event items endpoints.

Implements rules from guide section 8:
- GET/POST/PATCH/DELETE /after-items with title/text, owner, status (todo, done), note, when_label
- Follow-up work only (settling vendors, publishing photos, collecting feedback)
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
from app.models import AfterItem
from app.time_utils import format_ist

router = APIRouter(prefix="/after-items", tags=["after_items"])


def after_item_dict(a: AfterItem) -> dict[str, Any]:
    return {
        "id": str(a.id),
        "title": a.text,
        "text": a.text,
        "when_label": a.when_label,
        "owner": a.owner,
        "done": a.done,
        "status": "done" if a.done else "todo",
        "created_at": format_ist(a.created_at),
        "updated_at": format_ist(a.updated_at),
        "version": a.version,
    }


class AfterItemCreate(BaseModel):
    title: str | None = None
    text: str | None = None
    when_label: str | None = None
    owner: str | None = None
    status: str | None = "todo"
    done: bool | None = None


class AfterItemUpdate(BaseModel):
    title: str | None = None
    text: str | None = None
    when_label: str | None = None
    owner: str | None = None
    status: str | None = None
    done: bool | None = None


@router.get("")
def list_after_items(
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    items = db.scalars(select(AfterItem).order_by(AfterItem.created_at.asc())).all()
    return [after_item_dict(a) for a in items]


@router.post("", status_code=201)
def create_after_item(
    body: AfterItemCreate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    text = (body.title or body.text or "").strip()
    if not text:
        raise ApiError(400, "missing_text", "Title or text is required.")

    is_done = body.done if body.done is not None else (body.status == "done")
    item = AfterItem(
        text=text,
        when_label=body.when_label,
        owner=body.owner,
        done=is_done,
    )
    db.add(item)
    db.flush()

    write_audit(
        db,
        sess,
        page="after_the_event",
        action="create_after_item",
        entity="after_item",
        entity_id=str(item.id),
        changed_fields=["text", "when_label", "owner", "done"],
    )
    db.commit()
    db.refresh(item)
    return after_item_dict(item)


@router.patch("/{item_id}")
def update_after_item(
    item_id: uuid.UUID,
    body: AfterItemUpdate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    item = db.get(AfterItem, item_id)
    if not item:
        raise ApiError(404, "not_found", "After-event item not found.")

    changed = []
    if body.title is not None or body.text is not None:
        item.text = (body.title or body.text or "").strip()
        changed.append("text")
    if body.when_label is not None or "when_label" in body.model_fields_set:
        item.when_label = body.when_label
        changed.append("when_label")
    if body.owner is not None or "owner" in body.model_fields_set:
        item.owner = body.owner
        changed.append("owner")
    if body.done is not None:
        item.done = body.done
        changed.append("done")
    elif body.status is not None:
        item.done = (body.status == "done")
        changed.append("done")

    item.version += 1
    if changed:
        write_audit(
            db,
            sess,
            page="after_the_event",
            action="update_after_item",
            entity="after_item",
            entity_id=str(item.id),
            changed_fields=changed,
        )
    db.commit()
    db.refresh(item)
    return after_item_dict(item)


@router.delete("/{item_id}", status_code=204)
def delete_after_item(
    item_id: uuid.UUID,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    item = db.get(AfterItem, item_id)
    if not item:
        raise ApiError(404, "not_found", "After-event item not found.")

    db.delete(item)
    write_audit(
        db,
        sess,
        page="after_the_event",
        action="delete_after_item",
        entity="after_item",
        entity_id=str(item_id),
        changed_fields=["deleted"],
    )
    db.commit()
    return None
