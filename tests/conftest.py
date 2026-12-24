import os

os.environ["DATABASE_URL"] = "sqlite+pysqlite:///:memory:"
os.environ["COOKIE_SECURE"] = "false"
os.environ["SECRET_KEY"] = "test-secret-key-32-bytes-minimum"
os.environ["INITIAL_PASSWORD"] = "correct-horse-battery"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.auth import login_limiter  # noqa: E402
from app.db import engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Base  # noqa: E402

PASSWORD = "correct-horse-battery"
API = "/api/v1"



@pytest.fixture
def client():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    login_limiter.reset()
    with TestClient(app) as c:
        yield c


@pytest.fixture
def signed_in(client):
    r = client.post("/api/v1/auth/login", json={"password": PASSWORD, "device_label": "Gate tablet"})
    assert r.status_code == 200
    return client
