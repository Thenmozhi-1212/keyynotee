"""Tests for Budget, People, Vendors, Tasks, Issues, and After items."""
import pytest


def test_budget_lines_and_derived_totals(signed_in):
    # Set total budget to 400000
    res_b = signed_in.put("/api/v1/budget/total", json={"total_amount": 400000})
    assert res_b.status_code == 200

    # Add budget lines
    l1 = signed_in.post(
        "/api/v1/budget/lines",
        json={"name": "Venue", "planned": 150000, "paid": 50000, "note": "Advance"},
    ).json()
    assert l1["name"] == "Venue"
    assert l1["note"] == "Advance"

    l2 = signed_in.post(
        "/api/v1/budget/lines",
        json={"name": "Crew", "planned": 80000, "paid": 80000},
    ).json()
    # Note was not supplied; ensure it is not pre-filled
    assert l2["note"] is None

    # Get budget summary
    budget = signed_in.get("/api/v1/budget").json()
    totals = budget["totals"]
    assert totals["planned"] >= 230000
    assert totals["paid"] >= 130000
    assert totals["left"] == 400000 - totals["paid"]
    assert totals["unallocated"] == 400000 - totals["planned"]

    # Delete line
    del_res = signed_in.delete(f"/api/v1/budget/lines/{l1['id']}")
    assert del_res.status_code == 204


def test_people_divisions_and_arrived_toggle(signed_in):
    # Create division
    div = signed_in.post("/api/v1/divisions", json={"name": "Sound & Lighting"}).json()
    div_id = div["id"]

    # Create person with optional call_time
    p = signed_in.post(
        "/api/v1/people",
        json={
            "name": "Karthik Sound",
            "division_id": div_id,
            "role": "Sound Lead",
            "kind": "BINI",
            "call_time": "14:30",
            "is_lead": True,
        },
    ).json()
    assert p["name"] == "Karthik Sound"
    assert p["call_time"] == "14:30"
    assert p["arrived_at"] is None

    # Toggle arrived_at
    arr1 = signed_in.post(f"/api/v1/people/{p['id']}/arrived").json()
    assert arr1["arrived_at"] is not None

    # Second call clears arrived_at
    arr2 = signed_in.post(f"/api/v1/people/{p['id']}/arrived").json()
    assert arr2["arrived_at"] is None


def test_vendors_and_call_sheet(signed_in):
    # Create vendor
    v = signed_in.post(
        "/api/v1/vendors",
        json={
            "name": "Lens & Shutter Crew",
            "category": "Cameras",
            "status": "Booked",
            "quote": 75000,
            "call_time": "14:15",
            "notes": "Full cinema kit",
        },
    ).json()
    assert v["call_time"] == "14:15"

    # Call sheet groups people by division with earliest call time, and vendors
    sheet = signed_in.get("/api/v1/call-sheet").json()
    assert "divisions" in sheet
    assert "vendors" in sheet
    assert any(vendor["name"] == "Lens & Shutter Crew" for vendor in sheet["vendors"])


def test_tasks_due_date_and_overdue_derived(signed_in):
    # Task with offset
    t = signed_in.post(
        "/api/v1/tasks",
        json={
            "title": "Shortlist influencers",
            "area": "inv",
            "due_offset_days": 20,
            "status": "todo",
            "priority": "High",
        },
    ).json()
    assert t["title"] == "Shortlist influencers"
    assert t["due_date"] is not None
    assert "overdue" in t

    # Update to done
    t_patch = signed_in.patch(f"/api/v1/tasks/{t['id']}", json={"status": "done"}).json()
    assert t_patch["status"] == "done"
    assert t_patch["overdue"] is False


def test_issues_summary_and_resolved_at(signed_in):
    # Create issue
    iss = signed_in.post(
        "/api/v1/issues",
        json={
            "text": "Flicker on projector HDMI cable",
            "area": "venue",
            "severity": "high",
            "owner": "AV Operator",
            "status": "open",
        },
    ).json()
    assert iss["resolved_at"] is None

    # Update status to resolved -> sets resolved_at
    iss_res = signed_in.patch(
        f"/api/v1/issues/{iss['id']}",
        json={"status": "resolved"},
    ).json()
    assert iss_res["status"] == "resolved"
    assert iss_res["resolved_at"] is not None

    # Summary
    summary = signed_in.get("/api/v1/issues/summary").json()
    assert "open" in summary["by_status"]
    assert "resolved" in summary["by_status"]
    assert "high" in summary["by_severity"]


def test_after_items(signed_in):
    item = signed_in.post(
        "/api/v1/after-items",
        json={"title": "Settle invoice with Broadway Cinemas", "when_label": "T+1", "owner": "Producer"},
    ).json()
    assert item["title"] == "Settle invoice with Broadway Cinemas"
    assert item["done"] is False

    patch_item = signed_in.patch(
        f"/api/v1/after-items/{item['id']}",
        json={"done": True},
    ).json()
    assert patch_item["done"] is True
    assert patch_item["status"] == "done"
