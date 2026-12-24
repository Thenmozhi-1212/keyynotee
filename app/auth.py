"""Authentication, sessions, and rate limiting for Keynote Event Desk.

Principle: One shared event login credential.
Cookie: keynote_session, HttpOnly, SameSite=Lax, Secure (configurable), 12-hour sliding window.
"""
from __future__ import annotations

import time
import uuid
from collections import defaultdict, deque
from dataclasses import dataclass

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import Depends, Request, Response
from itsdangerous import BadSignature, URLSafeTimedSerializer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.db import get_db
from app.errors import ApiError
from app.models import EventSettings

COOKIE_NAME = "keynote_session"

_hasher = PasswordHasher()
_serializer = URLSafeTimedSerializer(settings.secret_key, salt="keynote-session-salt")


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, hashed: str) -> bool:
    try:
        return _hasher.verify(hashed, password)
    except (VerificationError, InvalidHashError):
        return False


def make_token(sid: str, epoch: int, device: str | None) -> str:
    return _serializer.dumps({"sid": sid, "epoch": epoch, "dev": device})


def read_token(token: str) -> dict | None:
    try:
        return _serializer.loads(token, max_age=settings.session_hours * 3600)
    except BadSignature:
        return None


class LoginLimiter:
    """Rate limit login: 5 failures/min per IP; lock for 5 minutes after 10 failures."""

    def __init__(self) -> None:
        self.reset()

    def reset(self) -> None:
        self._recent: dict[str, deque[float]] = defaultdict(deque)
        self._streak: dict[str, int] = defaultdict(int)
        self._locked_until: dict[str, float] = {}

    def check(self, ip: str) -> None:
        now = time.monotonic()
        until = self._locked_until.get(ip, 0)
        if until > now:
            wait = max(1, int(until - now) + 1)
            raise ApiError(
                429,
                "too_many_attempts",
                f"Too many sign-in attempts. Locked for {wait}s.",
                headers={"Retry-After": str(wait)},
            )
        q = self._recent[ip]
        while q and now - q[0] > 60:
            q.popleft()
        if len(q) >= 5:
            wait = max(1, int(60 - (now - q[0])) + 1)
            raise ApiError(
                429,
                "too_many_attempts",
                f"Too many sign-in attempts. Try again in {wait}s.",
                headers={"Retry-After": str(wait)},
            )

    def failure(self, ip: str) -> None:
        now = time.monotonic()
        self._recent[ip].append(now)
        self._streak[ip] += 1
        if self._streak[ip] >= 10:
            self._locked_until[ip] = now + 300  # 5 minutes
            self._streak[ip] = 0
            self._recent[ip].clear()

    def success(self, ip: str) -> None:
        self._recent.pop(ip, None)
        self._streak.pop(ip, None)
        self._locked_until.pop(ip, None)


login_limiter = LoginLimiter()


@dataclass
class SessionInfo:
    sid: str
    device: str | None
    ip: str


def client_ip(request: Request) -> str:
    # Use client host, or X-Forwarded-For if available
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "127.0.0.1"


def get_event_settings(db: Session) -> EventSettings:
    row = db.scalar(select(EventSettings).limit(1))
    if row is None:
        raise ApiError(500, "not_initialised", "Event settings row is missing.")
    return row


def set_session_cookie(response: Response, sid: str, epoch: int, device: str | None) -> None:
    token = make_token(sid, epoch, device)
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=settings.session_hours * 3600,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )


def require_session(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> SessionInfo:
    """Dependency: enforce valid session cookie on all protected routes."""
    unauthorised = ApiError(401, "unauthorised", "Sign in required.")
    token = request.cookies.get(COOKIE_NAME)
    if not token:
        raise unauthorised
    payload = read_token(token)
    if not payload:
        raise unauthorised
    ev = get_event_settings(db)
    if payload.get("epoch") != ev.session_epoch:
        # All sessions were invalidated after password change
        raise unauthorised
    # Sliding window: renew cookie for 12 hours on active requests (except logout)
    if not request.url.path.rstrip("/").endswith("/logout"):
        set_session_cookie(response, payload["sid"], ev.session_epoch, payload.get("dev"))
    return SessionInfo(sid=payload["sid"], device=payload.get("dev"), ip=client_ip(request))

