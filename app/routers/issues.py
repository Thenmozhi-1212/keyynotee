"""Issues endpoints.

Implements rules from guide section 8:
- GET/POST/PATCH/DELETE /issues with title/text, area, severity (low, medium, high), owner, status (open, in_progress, resolved)
- resolved_at set by the server when status becomes resolved
- GET /issues/summary returns counts by status and severity
"""
from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.auth import SessionInfo, require_session
from app.db import get_db
from app.errors import ApiError
from app.models import Issue
from app.time_utils import format_ist, utcnow

router = APIRouter(prefix="/issues", tags=["issues"])


def issue_dict(i: Issue) -> dict[str, Any]:
    return {
        "id": str(i.id),
        "title": i.text,
        "text": i.text,
        "area": i.area,
        "severity": i.severity,
        "owner": i.owner,
        "status": i.status,
        "note": i.note,
        "logged_at": format_ist(i.logged_at),
        "resolved_at": format_ist(i.resolved_at),
        "created_at": format_ist(i.created_at),
        "updated_at": format_ist(i.updated_at),
        "version": i.version,
    }


class IssueCreate(BaseModel):
    title: str | None = None
    text: str | None = None
    area: str | None = None
    severity: str = Field(default="low", pattern="^(low|medium|high)$")
    owner: str | None = None
    status: str = Field(default="open", pattern="^(open|in_progress|resolved)$")
    note: str | None = None


class IssueUpdate(BaseModel):
    title: str | None = None
    text: str | None = None
    area: str | None = None
    severity: str | None = Field(default=None, pattern="^(low|medium|high)$")
    owner: str | None = None
    status: str | None = Field(default=None, pattern="^(open|in_progress|resolved)$")
    note: str | None = None


@router.get("")
def list_issues(
    status: str | None = None,
    severity: str | None = None,
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    query = select(Issue).order_by(Issue.logged_at.desc())
    if status:
        query = query.where(Issue.status == status)
    if severity:
        query = query.where(Issue.severity == severity)
    issues = db.scalars(query).all()
    return [issue_dict(i) for i in issues]


@router.get("/summary")
def get_issues_summary(
    _: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    # Counts by status
    status_counts = {"open": 0, "in_progress": 0, "resolved": 0}
    s_rows = db.execute(select(Issue.status, func.count(Issue.id)).group_by(Issue.status)).all()
    for s, cnt in s_rows:
        if s in status_counts:
            status_counts[s] = cnt

    # Counts by severity
    severity_counts = {"low": 0, "medium": 0, "high": 0}
    sev_rows = db.execute(select(Issue.severity, func.count(Issue.id)).group_by(Issue.severity)).all()
    for sev, cnt in sev_rows:
        if sev in severity_counts:
            severity_counts[sev] = cnt

    total = sum(status_counts.values())
    return {
        "total": total,
        "by_status": status_counts,
        "by_severity": severity_counts,
    }


@router.post("", status_code=201)
def create_issue(
    body: IssueCreate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    text = (body.title or body.text or "").strip()
    if not text:
        raise ApiError(400, "missing_text", "Issue text or title is required.")

    resolved_at = utcnow() if body.status == "resolved" else None
    issue = Issue(
        text=text,
        area=body.area,
        severity=body.severity,
        owner=body.owner,
        status=body.status,
        note=body.note,
        resolved_at=resolved_at,
    )
    db.add(issue)
    db.flush()

    write_audit(
        db,
        sess,
        page="issues",
        action="create_issue",
        entity="issue",
        entity_id=str(issue.id),
        changed_fields=["text", "severity", "status"],
    )
    db.commit()
    db.refresh(issue)
    return issue_dict(issue)


@router.patch("/{issue_id}")
def update_issue(
    issue_id: uuid.UUID,
    body: IssueUpdate,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    issue = db.get(Issue, issue_id)
    if not issue:
        raise ApiError(404, "not_found", "Issue not found.")

    changed = []
    if body.title is not None or body.text is not None:
        issue.text = (body.title or body.text or "").strip()
        changed.append("text")
    if body.area is not None or "area" in body.model_fields_set:
        issue.area = body.area
        changed.append("area")
    if body.severity is not None:
        issue.severity = body.severity
        changed.append("severity")
    if body.owner is not None or "owner" in body.model_fields_set:
        issue.owner = body.owner
        changed.append("owner")
    if body.status is not None:
        old_status = issue.status
        issue.status = body.status
        # Rule: resolved_at set by the server when status becomes resolved
        if body.status == "resolved" and old_status != "resolved":
            issue.resolved_at = utcnow()
            changed.append("resolved_at")
        elif body.status != "resolved" and old_status == "resolved":
            issue.resolved_at = None
            changed.append("resolved_at")
        changed.append("status")
    if body.note is not None or "note" in body.model_fields_set:
        issue.note = body.note
        changed.append("note")

    issue.version += 1
    if changed:
        write_audit(
            db,
            sess,
            page="issues",
            action="update_issue",
            entity="issue",
            entity_id=str(issue.id),
            changed_fields=changed,
        )
    db.commit()
    db.refresh(issue)
    return issue_dict(issue)


@router.delete("/{issue_id}", status_code=204)
def delete_issue(
    issue_id: uuid.UUID,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    issue = db.get(Issue, issue_id)
    if not issue:
        raise ApiError(404, "not_found", "Issue not found.")

    db.delete(issue)
    write_audit(
        db,
        sess,
        page="issues",
        action="delete_issue",
        entity="issue",
        entity_id=str(issue_id),
        changed_fields=["deleted"],
    )
    db.commit()
    return None
