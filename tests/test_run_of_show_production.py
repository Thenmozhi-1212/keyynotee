"""Tests for Run of Show and Production endpoints."""
import pytest


def test_run_of_show_ordering_and_defaults(signed_in):
    # 1. Create first segment
    res1 = signed_in.post(
        "/api/v1/run-of-show",
        json={
            "start_time": "14:30",
            "length_min": 30,
            "segment": "Crew load-in",
            "cue_sound": "House music low",
        },
    )
    assert res1.status_code == 201
    seg1 = res1.json()
    assert seg1["start_time"] == "14:30"
    assert seg1["end_time"] == "15:00"
    assert seg1["length_min"] == 30
    assert seg1["cue_sound"] == "House music low"

    # 2. Create second segment without start_time -> should default to previous end (15:00)
    res2 = signed_in.post(
        "/api/v1/run-of-show",
        json={
            "length_min": 15,
            "segment": "Tech check",
        },
    )
    assert res2.status_code == 201
    seg2 = res2.json()
    assert seg2["start_time"] == "15:00"
    assert seg2["end_time"] == "15:15"

    # 3. Create a segment earlier than seg1 (14:00) -> re-sorts order
    res3 = signed_in.post(
        "/api/v1/run-of-show",
        json={
            "start_time": "14:00",
            "length_min": 20,
            "segment": "Venue gates open for crew",
        },
    )
    assert res3.status_code == 201

    # List run of show -> sorted by time
    ros = signed_in.get("/api/v1/run-of-show").json()
    assert len(ros) >= 3
    assert ros[0]["start_time"] == "14:00"
    assert ros[0]["segment"] == "Venue gates open for crew"
    assert ros[1]["start_time"] == "14:30"
    assert ros[2]["start_time"] == "15:00"


def test_stage_checks_and_keynote_time_items(signed_in):
    # Stage checks
    sc = signed_in.get("/api/v1/run-of-show/stage-checks").json()
    assert "water" in sc and "clicker" in sc

    patch_sc = signed_in.patch(
        "/api/v1/run-of-show/stage-checks",
        json={"water": True, "lapel": True},
    ).json()
    assert patch_sc["water"] is True
    assert patch_sc["lapel"] is True

    # Keynote time items
    kti1 = signed_in.post(
        "/api/v1/keynote-time-items",
        json={"segment": "Intro", "minutes": 4.5, "sort_order": 0},
    ).json()
    kti2 = signed_in.post(
        "/api/v1/keynote-time-items",
        json={"segment": "Main Demo", "minutes": 15.0, "sort_order": 1},
    ).json()

    items_res = signed_in.get("/api/v1/keynote-time-items").json()
    assert items_res["total_minutes"] >= 19.5
    assert len(items_res["items"]) >= 2

    # Delete one
    del_res = signed_in.delete(f"/api/v1/keynote-time-items/{kti1['id']}")
    assert del_res.status_code == 204


def test_content_piece_unlinked_when_segment_deleted(signed_in):
    # 1. Create a segment
    seg = signed_in.post(
        "/api/v1/run-of-show",
        json={"start_time": "16:45", "length_min": 10, "segment": "App intro video segment"},
    ).json()
    seg_id = seg["id"]

    # 2. Create content piece linked to segment
    content = signed_in.post(
        "/api/v1/production/content",
        json={
            "title": "3-minute app intro video",
            "kind": "Video",
            "segment_id": seg_id,
            "owner": "Motion Studio",
            "status": "done",
        },
    ).json()
    assert content["segment_id"] == seg_id
    assert content["segment_title"] == "App intro video segment"

    # 3. Delete the segment
    del_res = signed_in.delete(f"/api/v1/run-of-show/{seg_id}")
    assert del_res.status_code == 204

    # 4. Content piece is NOT deleted, but segment_id is now None and shows "No segment"
    content_list = signed_in.get("/api/v1/production/content").json()
    matching = next((c for c in content_list if c["id"] == content["id"]), None)
    assert matching is not None
    assert matching["segment_id"] is None
    assert matching["segment_title"] == "No segment"


def test_cameras_equipment_tech(signed_in):
    # Camera CRUD
    cam = signed_in.post(
        "/api/v1/production/cameras",
        json={
            "number": 1,
            "name": "Master wide",
            "position": "Rear riser",
            "framing": "Stage",
            "operator": "Crew Lead",
            "card_status": "Ready",
        },
    ).json()
    assert cam["number"] == 1
    assert "updated_at" in cam and "updated_by" in cam

    # Equipment CRUD
    eq = signed_in.post(
        "/api/v1/production/equipment",
        json={"category": "Sound", "name": "Lapel mics (2)", "state": "Tested"},
    ).json()
    assert eq["category"] == "Sound"

    # Tech check CRUD
    tc = signed_in.post(
        "/api/v1/production/tech",
        json={"text": "Projection 4K signal test", "done": False},
    ).json()
    assert tc["text"] == "Projection 4K signal test"
    assert tc["done"] is False

    tc_patch = signed_in.patch(
        f"/api/v1/production/tech/{tc['id']}",
        json={"done": True},
    ).json()
    assert tc_patch["done"] is True
