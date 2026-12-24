from sqlalchemy import select

from app.db import SessionLocal
from app.models import AuditLog
from tests.conftest import PASSWORD

API = "/api/v1"


def test_routes_need_a_session(client):
    r = client.get(f"{API}/auth/me")
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "unauthorised"


def test_wrong_password_rejected(client):
    r = client.post(f"{API}/auth/login", json={"password": "wrongpassword"})
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "bad_password"


def test_login_sets_httponly_cookie_and_no_store(client):
    r = client.post(f"{API}/auth/login", json={"password": PASSWORD, "device_label": "Gate tablet"})
    assert r.status_code == 200
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=lax" in cookie
    me = client.get(f"{API}/auth/me")
    assert me.status_code == 200
    assert me.json()["device_label"] == "Gate tablet"
    assert me.headers["cache-control"] == "no-store"


def test_logout_clears_session(signed_in):
    assert signed_in.post(f"{API}/auth/logout").status_code == 204
    assert signed_in.get(f"{API}/auth/me").status_code == 401


def test_rate_limit_after_five_failures(client):
    for _ in range(5):
        assert client.post(f"{API}/auth/login", json={"password": "bad"}).status_code == 401
    r = client.post(f"{API}/auth/login", json={"password": PASSWORD})  # even the right one gets blocked
    assert r.status_code == 429
    assert "retry-after" in r.headers


def test_password_change_invalidates_old_sessions(signed_in):
    old_cookie = signed_in.cookies.get("keynote_session")
    r = signed_in.put(
        f"{API}/settings/login-password",
        json={"current_password": PASSWORD, "new_password": "a-brand-new-pass"},
    )
    assert r.status_code == 204
    signed_in.cookies.set("keynote_session", old_cookie)  # replay old cookie
    assert signed_in.get(f"{API}/auth/me").status_code == 401
    assert signed_in.post(f"{API}/auth/login", json={"password": "a-brand-new-pass"}).status_code == 200


def test_password_change_needs_current_password(signed_in):
    r = signed_in.put(
        f"{API}/settings/login-password",
        json={"current_password": "wrong", "new_password": "a-brand-new-pass"},
    )
    assert r.status_code == 400
    assert "current_password" in r.json()["error"]["fields"]


def test_password_change_is_audited_without_the_password(signed_in):
    signed_in.put(
        f"{API}/settings/login-password",
        json={"current_password": PASSWORD, "new_password": "a-brand-new-pass"},
    )
    with SessionLocal() as db:
        row = db.scalar(select(AuditLog).where(AuditLog.action == "password_change"))
    assert row is not None
    assert row.actor == "Gate tablet"
    assert row.changed_fields == ["login_password"]
