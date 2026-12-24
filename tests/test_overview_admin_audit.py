"""Tests for Overview, Admin (clear/reset sample data), and Audit log."""
import pytest


def test_overview_endpoint_and_rehearsal_mode(signed_in):
    # Overview call
    res = signed_in.get("/api/v1/overview")
    assert res.status_code == 200
    data = res.json()

    assert "counts" in data
    assert "needs_attention" in data
    assert "guests_by_group" in data
    assert "readiness_by_division" in data
    assert "event_day_counters" in data
    assert "now_and_next" in data

    # Rehearsal mode with ?at=16:15
    res_sim = signed_in.get("/api/v1/overview?at=16:15")
    assert res_sim.status_code == 200
    sim_data = res_sim.json()
    assert sim_data["now_and_next"]["on_day"] is True
    assert sim_data["now_and_next"]["time"] == "16:15"


def test_audit_log_endpoint(signed_in):
    # Perform an audited action (e.g. create a guest)
    guest_res = signed_in.post(
        "/api/v1/guests",
        json={"name": "Audit Test Guest", "group": "inf"},
    )
    assert guest_res.status_code == 201

    # Query audit log
    audit_res = signed_in.get("/api/v1/audit?limit=10")
    assert audit_res.status_code == 200
    logs = audit_res.json()
    assert len(logs) > 0
    assert any(entry["action"] == "create_guest" for entry in logs)

    # Filter by entity
    guest_logs = signed_in.get("/api/v1/audit?entity=guest").json()
    assert all(entry["entity"] == "guest" for entry in guest_logs)


def test_clear_sample_data_requires_confirmation(signed_in):
    # Missing confirmation -> 400
    bad_res = signed_in.post("/api/v1/admin/clear-sample-data", json={"confirm": "NO"})
    assert bad_res.status_code == 400
    assert bad_res.json()["error"]["code"] == "invalid_confirmation"

    # Valid confirmation -> 200
    clear_res = signed_in.post("/api/v1/admin/clear-sample-data", json={"confirm": "CLEAR"})
    assert clear_res.status_code == 200
    assert clear_res.json()["ok"] is True

    # Check that guests are empty
    guests = signed_in.get("/api/v1/guests").json()
    assert len(guests["items"]) == 0

    # Check that settings, templates, and layout are preserved
    settings_res = signed_in.get("/api/v1/event-settings").json()
    assert settings_res["name"] is not None

    templates_res = signed_in.get("/api/v1/message-templates").json()
    assert len(templates_res) == 5

    layout_res = signed_in.get("/api/v1/seating/layout").json()
    assert "items" in layout_res


def test_reset_sample_data_populates_demo_seed(signed_in):
    # Reset sample data
    reset_res = signed_in.post("/api/v1/admin/reset-sample-data")
    assert reset_res.status_code == 200
    assert reset_res.json()["ok"] is True

    # Verify guests are repopulated
    guests = signed_in.get("/api/v1/guests").json()
    assert len(guests["items"]) > 0

    # Verify run of show is repopulated
    ros = signed_in.get("/api/v1/run-of-show").json()
    assert len(ros) > 0

    # Verify tasks are repopulated
    tasks = signed_in.get("/api/v1/tasks").json()
    assert len(tasks) > 0

    # Verify audit entry was written
    audit_res = signed_in.get("/api/v1/audit?limit=5").json()
    assert any(entry["action"] == "reset_sample_data" for entry in audit_res)
