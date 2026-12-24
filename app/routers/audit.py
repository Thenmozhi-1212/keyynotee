"""Audit log query endpoint.

Implements rules from guide section 9:
- GET /audit?entity=&entity_id=&limit= for the admin view
- actor is the device label typed at sign-in (optional free text, never a credential)
- Never stores phone numbers or passwords
"""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import SessionInfo, require_session
from app.db import get_db
from app.models import AuditLog
from app.time_utils import format_ist

router = APIRouter(prefix="/audit", tags=["audit"])


def audit_dict(a: AuditLog) -> dict[str, Any]:
    return {
        "id": str(a.id),
        "at": format_ist(a.at),
        "session_id": a.session_id,
        "actor": a.actor,
        "ip": a.ip,
        "page": a.page,
        "action": a.action,
        "entity": a.entity,
        "entity_id": a.entity_id,
        "changed_fields": a.changed_fields or [],
        "before": a.before,
        "after": a.after,
    }


@router.get("")
def list_audit_logs(
    entity: str | None = Query(default=None),
    entity_id: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    query = select(AuditLog).order_by(AuditLog.at.desc())
    if entity:
        query = query.where(AuditLog.entity == entity)
    if entity_id:
        query = query.where(AuditLog.entity_id == entity_id)

    logs = db.scalars(query.limit(limit)).all()
    return [audit_dict(a) for a in logs]
