"""Production endpoints.

Implements rules from guide section 8:
- Cues are the run of show (read from run of show, no second copy)
- GET /production/content, POST, PATCH, DELETE for content pieces (title/name, kind, segment_id, owner, status)
  - segment_id is FK to run_of_show.id; deleting segment sets it to null, page shows "No segment"
- /production/cameras, /production/equipment, /production/tech: plain CRUD over manual entries
- Every list returns updated_at and updated_by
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
from app.models import Camera, ContentPiece, Equipment, RunOfShow, TechCheck
from app.time_utils import format_ist

router = APIRouter(prefix="/production", tags=["production"])


class ContentCreate(BaseModel):
    title: str | None = None
    name: str | None = None
    kind: str | None = None
    segment_id: uuid.UUID | None = None
    run_of_show_id: uuid.UUID | None = None
    owner: str | None = None
    status: str | None = "todo"


class ContentUpdate(BaseModel):
    title: str | None = None
    name: str | None = None
    kind: str | None = None
    segment_id: uuid.UUID | None = None
    run_of_show_id: uuid.UUID | None = None
    owner: str | None = None
    status: str | None = None


class CameraIn(BaseModel):
    number: int | None = None
    name: str | None = None
    position: str | None = None
    framing: str | None = None
    operator: str | None = None
    card_status: str | None = None


class CameraUpdate(BaseModel):
    number: int | None = None
    name: str | None = None
    position: str | None = None
    framing: str | None = None
    operator: str | None = None
    card_status: str | None = None


class EquipmentIn(BaseModel):
    category: str | None = None
    name: str = Field(min_length=1, max_length=200)
    state: str | None = None


class EquipmentUpdate(BaseModel):
    category: str | None = None
    name: str | None = None
    state: str | None = None


class TechCheckIn(BaseModel):
    text: str = Field(min_length=1, max_length=300)
    done: bool = False


class TechCheckUpdate(BaseModel):
    text: str | None = None
    done: bool | None = None


# Content Pieces
@router.get("/content")
def list_content(
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    pieces = db.scalars(select(ContentPiece).order_by(ContentPiece.created_at.asc())).all()

    # Pre-fetch segment names
    seg_ids = [p.run_of_show_id for p in pieces if p.run_of_show_id]
    segs = {}
    if seg_ids:
        rows = db.scalars(select(RunOfShow).where(RunOfShow.id.in_(seg_ids))).all()
        for r in rows:
            segs[r.id] = r.segment

    items = []
    for p in pieces:
        seg_title = segs.get(p.run_of_show_id, "No segment") if p.run_of_show_id else "No segment"
        items.append(
            {
                "id": str(p.id),
                "title": p.name,
                "name": p.name,
                "kind": p.kind,
                "segment_id": str(p.run_of_show_id) if p.run_of_show_id else None,
                "segment_title": seg_title,
                "owner": p.owner,
                "status": p.status,
                "updated_at": format_ist(p.updated_at),
                "updated_by": sess.device or "Desk",
            }
        )
    return items


@router.post("/content", status_code=201)
def create_content(
    body: ContentCreate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    name = (body.title or body.name or "Untitled").strip()
    seg_id = body.segment_id or body.run_of_show_id
    if seg_id and not db.get(RunOfShow, seg_id):
        raise ApiError(400, "invalid_segment", "Run of show segment does not exist.")

    p = ContentPiece(
        name=name,
        kind=body.kind,
        run_of_show_id=seg_id,
        owner=body.owner,
        status=body.status,
    )
    db.add(p)
    db.flush()

    write_audit(
        db,
        sess,
        page="production",
        action="create_content",
        entity="content_piece",
        entity_id=str(p.id),
        changed_fields=["title", "kind", "segment_id", "owner", "status"],
    )
    db.commit()
    db.refresh(p)

    seg_title = db.scalar(select(RunOfShow.segment).where(RunOfShow.id == p.run_of_show_id)) if p.run_of_show_id else "No segment"
    return {
        "id": str(p.id),
        "title": p.name,
        "name": p.name,
        "kind": p.kind,
        "segment_id": str(p.run_of_show_id) if p.run_of_show_id else None,
        "segment_title": seg_title or "No segment",
        "owner": p.owner,
        "status": p.status,
        "updated_at": format_ist(p.updated_at),
        "updated_by": sess.device or "Desk",
    }


@router.patch("/content/{content_id}")
def update_content(
    content_id: uuid.UUID,
    body: ContentUpdate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    p = db.get(ContentPiece, content_id)
    if not p:
        raise ApiError(404, "not_found", "Content piece not found.")

    changed = []
    if body.title is not None or body.name is not None:
        p.name = (body.title or body.name or "").strip()
        changed.append("name")
    if body.kind is not None or "kind" in body.model_fields_set:
        p.kind = body.kind
        changed.append("kind")
    if body.segment_id is not None or body.run_of_show_id is not None or "segment_id" in body.model_fields_set:
        seg_id = body.segment_id or body.run_of_show_id
        if seg_id and not db.get(RunOfShow, seg_id):
            raise ApiError(400, "invalid_segment", "Run of show segment does not exist.")
        p.run_of_show_id = seg_id
        changed.append("run_of_show_id")
    if body.owner is not None or "owner" in body.model_fields_set:
        p.owner = body.owner
        changed.append("owner")
    if body.status is not None:
        p.status = body.status
        changed.append("status")

    p.version += 1
    if changed:
        write_audit(
            db,
            sess,
            page="production",
            action="update_content",
            entity="content_piece",
            entity_id=str(p.id),
            changed_fields=changed,
        )
    db.commit()
    db.refresh(p)

    seg_title = db.scalar(select(RunOfShow.segment).where(RunOfShow.id == p.run_of_show_id)) if p.run_of_show_id else "No segment"
    return {
        "id": str(p.id),
        "title": p.name,
        "name": p.name,
        "kind": p.kind,
        "segment_id": str(p.run_of_show_id) if p.run_of_show_id else None,
        "segment_title": seg_title or "No segment",
        "owner": p.owner,
        "status": p.status,
        "updated_at": format_ist(p.updated_at),
        "updated_by": sess.device or "Desk",
    }


@router.delete("/content/{content_id}", status_code=204)
def delete_content(
    content_id: uuid.UUID,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    p = db.get(ContentPiece, content_id)
    if not p:
        raise ApiError(404, "not_found", "Content piece not found.")

    db.delete(p)
    write_audit(
        db,
        sess,
        page="production",
        action="delete_content",
        entity="content_piece",
        entity_id=str(content_id),
        changed_fields=["deleted"],
    )
    db.commit()
    return None


# Cameras
@router.get("/cameras")
def list_cameras(
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    cams = db.scalars(select(Camera).order_by(Camera.number.asc().nulls_last())).all()
    return [
        {
            "id": str(c.id),
            "number": c.number,
            "name": c.name,
            "position": c.position,
            "framing": c.framing,
            "operator": c.operator,
            "card_status": c.card_status,
            "updated_at": format_ist(c.updated_at),
            "updated_by": sess.device or "Desk",
        }
        for c in cams
    ]


@router.post("/cameras", status_code=201)
def create_camera(
    body: CameraIn,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    cam = Camera(
        number=body.number,
        name=body.name,
        position=body.position,
        framing=body.framing,
        operator=body.operator,
        card_status=body.card_status,
    )
    db.add(cam)
    db.flush()
    write_audit(
        db,
        sess,
        page="production",
        action="create_camera",
        entity="camera",
        entity_id=str(cam.id),
        changed_fields=["number", "name", "operator"],
    )
    db.commit()
    db.refresh(cam)
    return {
        "id": str(cam.id),
        "number": cam.number,
        "name": cam.name,
        "position": cam.position,
        "framing": cam.framing,
        "operator": cam.operator,
        "card_status": cam.card_status,
        "updated_at": format_ist(cam.updated_at),
        "updated_by": sess.device or "Desk",
    }


@router.patch("/cameras/{camera_id}")
def update_camera(
    camera_id: uuid.UUID,
    body: CameraUpdate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    cam = db.get(Camera, camera_id)
    if not cam:
        raise ApiError(404, "not_found", "Camera not found.")

    changed = []
    if body.number is not None or "number" in body.model_fields_set:
        cam.number = body.number
        changed.append("number")
    if body.name is not None or "name" in body.model_fields_set:
        cam.name = body.name
        changed.append("name")
    if body.position is not None or "position" in body.model_fields_set:
        cam.position = body.position
        changed.append("position")
    if body.framing is not None or "framing" in body.model_fields_set:
        cam.framing = body.framing
        changed.append("framing")
    if body.operator is not None or "operator" in body.model_fields_set:
        cam.operator = body.operator
        changed.append("operator")
    if body.card_status is not None or "card_status" in body.model_fields_set:
        cam.card_status = body.card_status
        changed.append("card_status")

    cam.version += 1
    if changed:
        write_audit(
            db,
            sess,
            page="production",
            action="update_camera",
            entity="camera",
            entity_id=str(cam.id),
            changed_fields=changed,
        )
    db.commit()
    db.refresh(cam)
    return {
        "id": str(cam.id),
        "number": cam.number,
        "name": cam.name,
        "position": cam.position,
        "framing": cam.framing,
        "operator": cam.operator,
        "card_status": cam.card_status,
        "updated_at": format_ist(cam.updated_at),
        "updated_by": sess.device or "Desk",
    }


@router.delete("/cameras/{camera_id}", status_code=204)
def delete_camera(
    camera_id: uuid.UUID,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    cam = db.get(Camera, camera_id)
    if not cam:
        raise ApiError(404, "not_found", "Camera not found.")
    db.delete(cam)
    write_audit(
        db,
        sess,
        page="production",
        action="delete_camera",
        entity="camera",
        entity_id=str(camera_id),
        changed_fields=["deleted"],
    )
    db.commit()
    return None


# Equipment
@router.get("/equipment")
def list_equipment(
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    equip = db.scalars(select(Equipment).order_by(Equipment.category.asc(), Equipment.name.asc())).all()
    return [
        {
            "id": str(e.id),
            "category": e.category,
            "name": e.name,
            "state": e.state,
            "updated_at": format_ist(e.updated_at),
            "updated_by": sess.device or "Desk",
        }
        for e in equip
    ]


@router.post("/equipment", status_code=201)
def create_equipment(
    body: EquipmentIn,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    eq = Equipment(category=body.category, name=body.name.strip(), state=body.state)
    db.add(eq)
    db.flush()
    write_audit(
        db,
        sess,
        page="production",
        action="create_equipment",
        entity="equipment",
        entity_id=str(eq.id),
        changed_fields=["category", "name", "state"],
    )
    db.commit()
    db.refresh(eq)
    return {
        "id": str(eq.id),
        "category": eq.category,
        "name": eq.name,
        "state": eq.state,
        "updated_at": format_ist(eq.updated_at),
        "updated_by": sess.device or "Desk",
    }


@router.patch("/equipment/{equipment_id}")
def update_equipment(
    equipment_id: uuid.UUID,
    body: EquipmentUpdate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    eq = db.get(Equipment, equipment_id)
    if not eq:
        raise ApiError(404, "not_found", "Equipment item not found.")

    changed = []
    if body.category is not None or "category" in body.model_fields_set:
        eq.category = body.category
        changed.append("category")
    if body.name is not None:
        eq.name = body.name.strip()
        changed.append("name")
    if body.state is not None or "state" in body.model_fields_set:
        eq.state = body.state
        changed.append("state")

    eq.version += 1
    if changed:
        write_audit(
            db,
            sess,
            page="production",
            action="update_equipment",
            entity="equipment",
            entity_id=str(eq.id),
            changed_fields=changed,
        )
    db.commit()
    db.refresh(eq)
    return {
        "id": str(eq.id),
        "category": eq.category,
        "name": eq.name,
        "state": eq.state,
        "updated_at": format_ist(eq.updated_at),
        "updated_by": sess.device or "Desk",
    }


@router.delete("/equipment/{equipment_id}", status_code=204)
def delete_equipment(
    equipment_id: uuid.UUID,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    eq = db.get(Equipment, equipment_id)
    if not eq:
        raise ApiError(404, "not_found", "Equipment item not found.")
    db.delete(eq)
    write_audit(
        db,
        sess,
        page="production",
        action="delete_equipment",
        entity="equipment",
        entity_id=str(equipment_id),
        changed_fields=["deleted"],
    )
    db.commit()
    return None


# Tech Checks
@router.get("/tech")
def list_tech_checks(
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    checks = db.scalars(select(TechCheck).order_by(TechCheck.created_at.asc())).all()
    return [
        {
            "id": str(t.id),
            "text": t.text,
            "done": t.done,
            "updated_at": format_ist(t.updated_at),
            "updated_by": sess.device or "Desk",
        }
        for t in checks
    ]


@router.post("/tech", status_code=201)
def create_tech_check(
    body: TechCheckIn,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    tc = TechCheck(text=body.text.strip(), done=body.done)
    db.add(tc)
    db.flush()
    write_audit(
        db,
        sess,
        page="production",
        action="create_tech_check",
        entity="tech_check",
        entity_id=str(tc.id),
        changed_fields=["text", "done"],
    )
    db.commit()
    db.refresh(tc)
    return {
        "id": str(tc.id),
        "text": tc.text,
        "done": tc.done,
        "updated_at": format_ist(tc.updated_at),
        "updated_by": sess.device or "Desk",
    }


@router.patch("/tech/{check_id}")
def update_tech_check(
    check_id: uuid.UUID,
    body: TechCheckUpdate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    tc = db.get(TechCheck, check_id)
    if not tc:
        raise ApiError(404, "not_found", "Tech check not found.")

    changed = []
    if body.text is not None:
        tc.text = body.text.strip()
        changed.append("text")
    if body.done is not None:
        tc.done = body.done
        changed.append("done")

    tc.version += 1
    if changed:
        write_audit(
            db,
            sess,
            page="production",
            action="update_tech_check",
            entity="tech_check",
            entity_id=str(tc.id),
            changed_fields=changed,
        )
    db.commit()
    db.refresh(tc)
    return {
        "id": str(tc.id),
        "text": tc.text,
        "done": tc.done,
        "updated_at": format_ist(tc.updated_at),
        "updated_by": sess.device or "Desk",
    }


@router.delete("/tech/{check_id}", status_code=204)
def delete_tech_check(
    check_id: uuid.UUID,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    tc = db.get(TechCheck, check_id)
    if not tc:
        raise ApiError(404, "not_found", "Tech check not found.")
    db.delete(tc)
    write_audit(
        db,
        sess,
        page="production",
        action="delete_tech_check",
        entity="tech_check",
        entity_id=str(check_id),
        changed_fields=["deleted"],
    )
    db.commit()
    return None
