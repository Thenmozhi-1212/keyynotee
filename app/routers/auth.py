import uuid

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.auth import (
    COOKIE_NAME, SessionInfo, client_ip, get_event_settings, login_limiter,
    require_session, set_session_cookie, verify_password,
)
from app.db import get_db
from app.errors import ApiError

router = APIRouter(prefix="/auth", tags=["auth"])


class LoginIn(BaseModel):
    password: str = Field(min_length=1, max_length=200)
    device_label: str | None = Field(default=None, max_length=60)


@router.post("/login")
def login(
    body: LoginIn,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    ip = client_ip(request)
    login_limiter.check(ip)
    ev = get_event_settings(db)
    if not verify_password(body.password, ev.login_password_hash):
        login_limiter.failure(ip)
        raise ApiError(401, "bad_password", "Wrong password.")
    login_limiter.success(ip)
    sid = uuid.uuid4().hex
    set_session_cookie(response, sid, ev.session_epoch, body.device_label)
    return {"ok": True}


@router.post("/logout", status_code=204)
def logout(response: Response, _: SessionInfo = Depends(require_session)):
    response.delete_cookie(COOKIE_NAME, path="/")




@router.get("/me")
def me(sess: SessionInfo = Depends(require_session)):
    return {
        "authenticated": True,
        "session_id": sess.sid,
        "device_label": sess.device,
    }
