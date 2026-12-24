from tests.conftest import API


def test_checkin_flow_and_idempotency(signed_in):
    # Create pending guest -> check-in rejected with 409 not_confirmed
    g = signed_in.post(f"{API}/guests", json={"name": "Priya Creator", "group": "inf", "reply": "pending"}).json()
    gid = g["id"]

    r_bad = signed_in.post(f"{API}/guests/{gid}/check-in")
    assert r_bad.status_code == 409
    assert r_bad.json()["error"]["code"] == "not_confirmed"

    # Confirm guest
    signed_in.patch(f"{API}/guests/{gid}", json={"reply": "confirmed"})

    # Check-in succeeds
    r_ok = signed_in.post(f"{API}/guests/{gid}/check-in")
    assert r_ok.status_code == 200
    first_time = r_ok.json()["checked_in_at"]
    assert first_time is not None

    # Repeated check-in returns existing state (idempotent, same checked_in_at)
    r_repeat = signed_in.post(f"{API}/guests/{gid}/check-in")
    assert r_repeat.status_code == 200
    assert r_repeat.json()["checked_in_at"] == first_time

    # Explicit undo clears checked_in_at
    r_undo = signed_in.post(f"{API}/guests/{gid}/check-in", json={"undo": True})
    assert r_undo.status_code == 200
    assert r_undo.json()["checked_in_at"] is None


def test_qr_scan_and_search(signed_in):
    g = signed_in.post(f"{API}/guests", json={"name": "QR Guest", "group": "biz", "reply": "confirmed"}).json()
    code = g["pass_code"]

    # Valid QR payload: W2F-KEYNOTE|<pass_code>
    res_qr = signed_in.get(f"{API}/checkin/search?q=W2F-KEYNOTE|{code}")
    assert res_qr.status_code == 200
    assert len(res_qr.json()) == 1
    assert res_qr.json()[0]["id"] == g["id"]

    # Wrong QR prefix -> returns 404
    res_bad_prefix = signed_in.get(f"{API}/checkin/search?q=WRONG-PREFIX|{code}")
    assert res_bad_prefix.status_code == 404

    # Non-existent code -> returns 404
    res_no_code = signed_in.get(f"{API}/checkin/search?q=W2F-KEYNOTE|W2F-BIZ-999")
    assert res_no_code.status_code == 404


def test_seating_layout_and_freed_seats(signed_in):
    # Set layout with Row A (10 seats) and Row B (10 seats)
    layout_data = [
        {"type": "row", "label": "A", "seats": 10, "gaps": [5]},
        {"type": "row", "label": "B", "seats": 10, "gaps": []},
    ]
    r = signed_in.put(f"{API}/seating/layout", json={"items": layout_data})
    assert r.status_code == 200
    assert r.json()["freed"] == 0

    # Create confirmed, checked in, release-signed guest
    g = signed_in.post(f"{API}/guests", json={"name": "Seated Guest", "group": "inf", "reply": "confirmed"}).json()
    gid = g["id"]
    signed_in.post(f"{API}/guests/{gid}/check-in")
    signed_in.put(f"{API}/guests/{gid}/release", json={"signed": True})

    # Assign seat A10
    assign = signed_in.put(f"{API}/guests/{gid}/seat", json={"seat_id": "A10"})
    assert assign.status_code == 200
    assert assign.json()["seat_id"] == "A10"

    # Save new layout where Row A only has 5 seats (A10 is no longer valid!)
    new_layout = [
        {"type": "row", "label": "A", "seats": 5, "gaps": []},
    ]
    r2 = signed_in.put(f"{API}/seating/layout", json={"items": new_layout})
    assert r2.status_code == 200
    assert r2.json()["freed"] == 1

    # Guest's seat_id is now freed (None)
    g_updated = signed_in.get(f"{API}/guests/{gid}").json()
    assert g_updated["seat_id"] is None


def test_server_enforced_seat_gate(signed_in):
    # Layout with Row A (10 seats)
    signed_in.put(f"{API}/seating/layout", json={"items": [{"type": "row", "label": "A", "seats": 10, "gaps": []}]})

    # Create guest in pending state
    g1 = signed_in.post(f"{API}/guests", json={"name": "Gate Guest 1", "group": "inf", "reply": "pending"}).json()
    gid1 = g1["id"]

    # 1. Not confirmed -> 409 not_confirmed
    r1 = signed_in.put(f"{API}/guests/{gid1}/seat", json={"seat_id": "A1"})
    assert r1.status_code == 409
    assert r1.json()["error"]["code"] == "not_confirmed"

    # Confirm guest
    signed_in.patch(f"{API}/guests/{gid1}", json={"reply": "confirmed"})

    # 2. Not checked in -> 409 not_checked_in
    r2 = signed_in.put(f"{API}/guests/{gid1}/seat", json={"seat_id": "A1"})
    assert r2.status_code == 409
    assert r2.json()["error"]["code"] == "not_checked_in"

    # Check in guest
    signed_in.post(f"{API}/guests/{gid1}/check-in")

    # 3. Release missing -> 409 release_missing
    r3 = signed_in.put(f"{API}/guests/{gid1}/seat", json={"seat_id": "A1"})
    assert r3.status_code == 409
    assert r3.json()["error"]["code"] == "release_missing"

    # Sign release
    signed_in.put(f"{API}/guests/{gid1}/release", json={"signed": True})

    # 4. No such seat -> 409 no_such_seat
    r4 = signed_in.put(f"{API}/guests/{gid1}/seat", json={"seat_id": "Z99"})
    assert r4.status_code == 409
    assert r4.json()["error"]["code"] == "no_such_seat"

    # Now all gates pass -> seat assigned!
    r_ok = signed_in.put(f"{API}/guests/{gid1}/seat", json={"seat_id": "A1"})
    assert r_ok.status_code == 200
    assert r_ok.json()["seat_id"] == "A1"

    # Create Guest 2, meet all prerequisites
    g2 = signed_in.post(f"{API}/guests", json={"name": "Gate Guest 2", "group": "inf", "reply": "confirmed"}).json()
    gid2 = g2["id"]
    signed_in.post(f"{API}/guests/{gid2}/check-in")
    signed_in.put(f"{API}/guests/{gid2}/release", json={"signed": True})

    # 5. Seat taken by Guest 1 -> 409 seat_taken
    r_taken = signed_in.put(f"{API}/guests/{gid2}/seat", json={"seat_id": "A1"})
    assert r_taken.status_code == 409
    assert r_taken.json()["error"]["code"] == "seat_taken"

    # Guest 1 moving to free seat A2 works
    r_move = signed_in.put(f"{API}/guests/{gid1}/seat", json={"seat_id": "A2"})
    assert r_move.status_code == 200
    assert r_move.json()["seat_id"] == "A2"

    # Now A1 is free and Guest 2 can take it!
    r_take_freed = signed_in.put(f"{API}/guests/{gid2}/seat", json={"seat_id": "A1"})
    assert r_take_freed.status_code == 200
    assert r_take_freed.json()["seat_id"] == "A1"


def test_walk_in_creates_confirmed_guest(signed_in):
    r = signed_in.post(f"{API}/guests/walk-in", json={"name": "Sudden Walkin", "group": "biz"})
    assert r.status_code == 201
    g = r.json()
    assert g["name"] == "Sudden Walkin"
    assert g["reply"] == "confirmed"
    assert g["notes"] == "Walk-in"
    assert g["pass_code"].startswith("W2F-BIZ-")
