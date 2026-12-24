"""Audit logging for Keynote Event Desk.

Rule: Sensitive actions record time, page, action, actor, entity, entity_id, changed_fields.
CRITICAL PRIVACY RULE: Never record phone numbers or passwords in values or before/after dictionaries!
Only record field names in changed_fields.
"""
from __future__ import annotations

from typing import Any

from sqlalchemy.orm import Session

from app.auth import SessionInfo
from app.models import AuditLog
from app.time_utils import utcnow

SENSITIVE_KEYS = {"phone", "password", "login_password", "login_password_hash", "current_password", "new_password"}


def sanitize_dict(data: dict[str, Any] | None) -> dict[str, Any] | None:
    if not data:
        return None
    cleaned = {}
    for k, v in data.items():
        if k in SENSITIVE_KEYS:
            cleaned[k] = "[REDACTED]"
        else:
            cleaned[k] = v
    return cleaned


def write_audit(
    db: Session,
    sess: SessionInfo,
    *,
    action: str,
    page: str | None = None,
    entity: str | None = None,
    entity_id: str | None = None,
    changed_fields: list[str] | None = None,
    before: dict[str, Any] | None = None,
    after: dict[str, Any] | None = None,
) -> AuditLog:
    """Writes an audit row. Caller commits db transaction."""
    entry = AuditLog(
        at=utcnow(),
        session_id=sess.sid,
        actor=sess.device,
        ip=sess.ip,
        page=page,
        action=action,
        entity=entity,
        entity_id=entity_id,
        changed_fields=changed_fields,
        before=sanitize_dict(before),
        after=sanitize_dict(after),
    )
    db.add(entry)
    return entry
