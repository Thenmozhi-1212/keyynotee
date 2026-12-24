from tests.conftest import API


def test_guest_crud_and_mod_role(signed_in):
    # Mod group forces role = "Model"
    r = signed_in.post(
        f"{API}/guests",
        json={"name": "Kavya Model", "group": "mod", "role": "Singer", "phone": "  ", "instagram": ""},
    )
    assert r.status_code == 201
    g = r.json()
    assert g["role"] == "Model"
    assert g["pass_code"] == "W2F-MOD-001"
    assert g["phone"] is None
    assert g["instagram"] is None

    # Next mod gets W2F-MOD-002
    r2 = signed_in.post(
        f"{API}/guests",
        json={"name": "Second Model", "group": "mod"},
    )
    assert r2.status_code == 201
    assert r2.json()["pass_code"] == "W2F-MOD-002"

    # Soft delete first guest
    del_r = signed_in.delete(f"{API}/guests/{g['id']}")
    assert del_r.status_code == 204

    # Deleted guest should not be in list
    lst = signed_in.get(f"{API}/guests?group=mod").json()
    assert lst["total"] == 1
    assert lst["items"][0]["id"] == r2.json()["id"]

    # Even though W2F-MOD-001 was deleted, next code is unique across deleted guests -> W2F-MOD-003
    r3 = signed_in.post(
        f"{API}/guests",
        json={"name": "Third Model", "group": "mod"},
    )
    assert r3.status_code == 201
    assert r3.json()["pass_code"] == "W2F-MOD-003"


def test_reply_change_clears_seat(signed_in):
    # Create confirmed guest with seat
    r = signed_in.post(
        f"{API}/guests",
        json={"name": "Aarav Tech", "group": "inf", "reply": "confirmed"},
    )
    gid = r.json()["id"]

    # Simulate seat assigned via patch
    patch_seat = signed_in.patch(f"{API}/guests/{gid}", json={"notes": "VIP", "reply": "confirmed"})
    # Manually check setting reply to pending clears seat
    # First assign seat_id directly
    from app.db import SessionLocal
    from app.models import Guest
    import uuid
    with SessionLocal() as db:
        guest_obj = db.get(Guest, uuid.UUID(gid))
        guest_obj.seat_id = "A01"
        db.commit()

    check = signed_in.get(f"{API}/guests/{gid}").json()
    assert check["seat_id"] == "A01"

    # Changing reply to declined or pending clears seat_id
    p = signed_in.patch(f"{API}/guests/{gid}", json={"reply": "declined"})
    assert p.status_code == 200
    assert p.json()["seat_id"] is None
    assert p.json()["reply"] == "declined"


def test_pass_pdf_gate(signed_in):
    # Pending guest -> pass.pdf returns 409 not_confirmed
    r = signed_in.post(
        f"{API}/guests",
        json={"name": "Pending Guest", "group": "biz", "reply": "pending"},
    )
    gid = r.json()["id"]
    code = r.json()["pass_code"]

    pdf_res = signed_in.get(f"{API}/guests/{gid}/pass.pdf")
    assert pdf_res.status_code == 409
    assert pdf_res.json()["error"]["code"] == "not_confirmed"

    # Confirm guest
    signed_in.patch(f"{API}/guests/{gid}", json={"reply": "confirmed"})

    # Now pass.pdf returns 200 PDF attachment
    pdf_ok = signed_in.get(f"{API}/guests/{gid}/pass.pdf")
    assert pdf_ok.status_code == 200
    assert pdf_ok.headers["content-type"] == "application/pdf"
    assert f'pass-{code}.pdf' in pdf_ok.headers["content-disposition"]
    assert len(pdf_ok.content) > 1000  # valid PDF generated


def test_capacity_warn_only(signed_in):
    # Set capacity to 1
    signed_in.put(f"{API}/event-settings", json={"hall_capacity": 1})

    # Guest 1 confirmed -> within capacity
    r1 = signed_in.post(f"{API}/guests", json={"name": "Guest 1", "group": "biz", "reply": "confirmed"})
    assert r1.status_code == 201
    assert "warnings" not in r1.json()

    # Guest 2 confirmed -> capacity exceeded! Returns 200/201 with warning, NOT 400/409
    r2 = signed_in.post(f"{API}/guests", json={"name": "Guest 2", "group": "biz", "reply": "confirmed"})
    assert r2.status_code == 201
    assert "warnings" in r2.json()
    assert r2.json()["warnings"][0]["code"] == "capacity_exceeded"
    assert r2.json()["warnings"][0]["confirmed"] == 2
    assert r2.json()["warnings"][0]["capacity"] == 1


def test_if_match_optimistic_locking(signed_in):
    # Create guest
    g = signed_in.post(f"{API}/guests", json={"name": "Locking Guest", "group": "inf"}).json()
    gid = g["id"]
    version = str(g["version"])

    # Matching If-Match succeeds
    r_ok = signed_in.patch(
        f"{API}/guests/{gid}",
        json={"notes": "First update"},
        headers={"If-Match": version},
    )
    assert r_ok.status_code == 200
    assert r_ok.json()["version"] == g["version"] + 1

    # Stale If-Match returns 412 Precondition Failed
    r_stale = signed_in.patch(
        f"{API}/guests/{gid}",
        json={"notes": "Stale update"},
        headers={"If-Match": version},
    )
    assert r_stale.status_code == 412
    assert r_stale.json()["error"]["code"] == "precondition_failed"

