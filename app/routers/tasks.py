"""Tasks endpoints.

Implements rules from guide section 5:
- GET/POST/PATCH/DELETE /tasks
- due_date = event_date - due_offset_days
- overdue = status != done and due_date < today
- Derived values computed on the fly, changing event date needs no task update
"""
from __future__ import annotations

import uuid
from datetime import date, timedelta
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.auth import SessionInfo, get_event_settings, require_session
from app.db import get_db
from app.errors import ApiError
from app.models import Person, Task
from app.time_utils import format_ist

router = APIRouter(prefix="/tasks", tags=["tasks"])


def task_dict(t: Task, event_date: date | None, today: date, owner_name: str | None = None) -> dict[str, Any]:
    due_date = None
    overdue = False
    if event_date is not None:
        due_date = event_date - timedelta(days=t.due_offset_days)
        overdue = (t.status != "done") and (due_date < today)

    return {
        "id": str(t.id),
        "title": t.title,
        "area": t.area,
        "due_offset_days": t.due_offset_days,
        "due_date": due_date.isoformat() if due_date else None,
        "overdue": overdue,
        "status": t.status,
        "priority": t.priority,
        "owner_person_id": str(t.owner_person_id) if t.owner_person_id else None,
        "owner_name": owner_name,
        "note": t.note,
        "created_at": format_ist(t.created_at),
        "updated_at": format_ist(t.updated_at),
        "version": t.version,
    }


class TaskCreate(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    area: str | None = None
    due_offset_days: int = 0
    status: str = "todo"
    priority: str | None = None
    owner_person_id: uuid.UUID | None = None
    note: str | None = None


class TaskUpdate(BaseModel):
    title: str | None = None
    area: str | None = None
    due_offset_days: int | None = None
    status: str | None = None
    priority: str | None = None
    owner_person_id: uuid.UUID | None = None
    note: str | None = None


@router.get("")
def list_tasks(
    status: str | None = None,
    area: str | None = None,
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    ev = get_event_settings(db)
    today = date.today()

    query = select(Task).order_by(Task.due_offset_days.desc(), Task.title.asc())
    if status:
        query = query.where(Task.status == status)
    if area:
        query = query.where(Task.area == area)

    tasks = db.scalars(query).all()

    owner_ids = [t.owner_person_id for t in tasks if t.owner_person_id]
    owners_map = {}
    if owner_ids:
        people = db.scalars(select(Person).where(Person.id.in_(owner_ids))).all()
        for p in people:
            owners_map[p.id] = p.name

    return [task_dict(t, ev.event_date, today, owners_map.get(t.owner_person_id)) for t in tasks]


@router.post("", status_code=201)
def create_task(
    body: TaskCreate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    ev = get_event_settings(db)
    today = date.today()

    if body.owner_person_id and not db.get(Person, body.owner_person_id):
        raise ApiError(400, "invalid_owner", "Owner person does not exist.")

    task = Task(
        title=body.title.strip(),
        area=body.area,
        due_offset_days=body.due_offset_days,
        status=body.status,
        priority=body.priority,
        owner_person_id=body.owner_person_id,
        note=body.note,
    )
    db.add(task)
    db.flush()

    write_audit(
        db,
        sess,
        page="tasks",
        action="create_task",
        entity="task",
        entity_id=str(task.id),
        changed_fields=["title", "status", "due_offset_days"],
    )
    db.commit()
    db.refresh(task)

    owner_name = db.scalar(select(Person.name).where(Person.id == task.owner_person_id)) if task.owner_person_id else None
    return task_dict(task, ev.event_date, today, owner_name)


@router.patch("/{task_id}")
def update_task(
    task_id: uuid.UUID,
    body: TaskUpdate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    ev = get_event_settings(db)
    today = date.today()

    task = db.get(Task, task_id)
    if not task:
        raise ApiError(404, "not_found", "Task not found.")

    changed = []
    if body.title is not None:
        task.title = body.title.strip()
        changed.append("title")
    if body.area is not None or "area" in body.model_fields_set:
        task.area = body.area
        changed.append("area")
    if body.due_offset_days is not None:
        task.due_offset_days = body.due_offset_days
        changed.append("due_offset_days")
    if body.status is not None:
        task.status = body.status
        changed.append("status")
    if body.priority is not None or "priority" in body.model_fields_set:
        task.priority = body.priority
        changed.append("priority")
    if body.owner_person_id is not None or "owner_person_id" in body.model_fields_set:
        if body.owner_person_id and not db.get(Person, body.owner_person_id):
            raise ApiError(400, "invalid_owner", "Owner person does not exist.")
        task.owner_person_id = body.owner_person_id
        changed.append("owner_person_id")
    if body.note is not None or "note" in body.model_fields_set:
        task.note = body.note
        changed.append("note")

    task.version += 1
    if changed:
        write_audit(
            db,
            sess,
            page="tasks",
            action="update_task",
            entity="task",
            entity_id=str(task.id),
            changed_fields=changed,
        )
    db.commit()
    db.refresh(task)

    owner_name = db.scalar(select(Person.name).where(Person.id == task.owner_person_id)) if task.owner_person_id else None
    return task_dict(task, ev.event_date, today, owner_name)


@router.delete("/{task_id}", status_code=204)
def delete_task(
    task_id: uuid.UUID,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    task = db.get(Task, task_id)
    if not task:
        raise ApiError(404, "not_found", "Task not found.")

    db.delete(task)
    write_audit(
        db,
        sess,
        page="tasks",
        action="delete_task",
        entity="task",
        entity_id=str(task_id),
        changed_fields=["deleted"],
    )
    db.commit()
    return None
