"""Admin sample data management endpoints.

Implements rules from guide section 9:
- POST /admin/clear-sample-data empties guests, stages, hampers issued, seating assignments,
  run of show, content, cameras, equipment, tech, budget lines, issues and after items in one transaction.
  It keeps event settings, message templates, seating layout and the shared login.
  Requires the body {confirm: "CLEAR"} and writes an audit row.
- POST /admin/reset-sample-data restores the demo seed.
  Disabled in production through an environment flag (settings.allow_reset_sample_data).
"""
from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.auth import SessionInfo, require_session
from app.config import settings
from app.db import get_db
from app.errors import ApiError
from app.seed import clear_sample_data, seed_demo_data

router = APIRouter(prefix="/admin", tags=["admin"])


class ClearSampleDataRequest(BaseModel):
    confirm: str


@router.post("/clear-sample-data")
def clear_sample_data_endpoint(
    body: ClearSampleDataRequest,
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    if body.confirm != "CLEAR":
        raise ApiError(400, "invalid_confirmation", "You must confirm with 'CLEAR'.")

    clear_sample_data(db)

    write_audit(
        db,
        sess,
        page="settings",
        action="clear_sample_data",
        entity="system",
        entity_id=None,
        changed_fields=["all_sample_data_cleared"],
    )
    db.commit()

    return {"ok": True, "message": "Sample data cleared successfully."}


@router.post("/reset-sample-data")
def reset_sample_data_endpoint(
    sess: SessionInfo = Depends(require_session),
    db: Session = Depends(get_db),
):
    if not settings.allow_reset_sample_data:
        raise ApiError(403, "reset_disabled", "Reset sample data is disabled in this environment.")

    clear_sample_data(db)
    seed_demo_data(db)

    write_audit(
        db,
        sess,
        page="settings",
        action="reset_sample_data",
        entity="system",
        entity_id=None,
        changed_fields=["all_sample_data_reset"],
    )
    db.commit()

    return {"ok": True, "message": "Sample data reset to demo seed."}
