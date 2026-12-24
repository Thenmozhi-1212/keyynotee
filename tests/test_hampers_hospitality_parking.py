from tests.conftest import API


def test_hampers_kit_mapping_and_pagination(signed_in):
    # Create 1 influencer and 1 model confirmed guest
    g_inf = signed_in.post(f"{API}/guests", json={"name": "Inf One", "group": "inf", "reply": "confirmed"}).json()
    g_mod = signed_in.post(f"{API}/guests", json={"name": "Mod One", "group": "mod", "reply": "confirmed"}).json()

    # Rule: Influencer kit need counts groups inf and mod. No model kit.
    hampers = signed_in.get(f"{API}/hampers").json()
    inf_kit = next(k for k in hampers if k["code"] == "inf")
    assert inf_kit["need"] == 2  # 1 inf + 1 mod
    assert not any(k["code"] == "mod" for k in hampers)

    # Issue hamper without check-in -> 409 not_checked_in
    r_bad = signed_in.post(f"{API}/guests/{g_inf['id']}/hamper")
    assert r_bad.status_code == 409
    assert r_bad.json()["error"]["code"] == "not_checked_in"

    # Check in g_inf and issue hamper
    signed_in.post(f"{API}/guests/{g_inf['id']}/check-in")
    r_issue = signed_in.post(f"{API}/guests/{g_inf['id']}/hamper")
    assert r_issue.status_code == 200
    assert r_issue.json()["hamper"]["kit"] == "inf"
    first_issued_at = r_issue.json()["hamper"]["issued_at"]

    # Repeated issue is idempotent -> returns existing record
    r_rep = signed_in.post(f"{API}/guests/{g_inf['id']}/hamper")
    assert r_rep.status_code == 200
    assert r_rep.json()["hamper"]["issued_at"] == first_issued_at

    # Delete undoes issue
    r_del = signed_in.delete(f"{API}/guests/{g_inf['id']}/hamper")
    assert r_del.status_code == 200
    assert r_del.json()["hamper"] is None

    # Issue-desk pagination default 10
    desk = signed_in.get(f"{API}/hampers/issue-desk").json()
    assert desk["per_page"] == 10
    assert desk["page"] == 1


def test_hospitality_snack_meal_and_summary(signed_in):
    # Guest snack requires check-in
    g = signed_in.post(f"{API}/guests", json={"name": "Snack Guest", "group": "biz", "reply": "confirmed"}).json()
    gid = g["id"]

    r_bad = signed_in.post(f"{API}/guests/{gid}/snack")
    assert r_bad.status_code == 409
    assert r_bad.json()["error"]["code"] == "not_checked_in"

    # Check in and serve snack
    signed_in.post(f"{API}/guests/{gid}/check-in")
    r_snack = signed_in.post(f"{API}/guests/{gid}/snack")
    assert r_snack.status_code == 200
    assert r_snack.json()["snack_at"] is not None

    # Toggle snack again -> cancels snack
    r_cancel = signed_in.post(f"{API}/guests/{gid}/snack")
    assert r_cancel.status_code == 200
    assert r_cancel.json()["snack_at"] is None

    # Re-serve snack
    signed_in.post(f"{API}/guests/{gid}/snack")

    # Add a person directly to db to test meal toggle
    from app.db import SessionLocal
    from app.models import Person, PersonKind
    with SessionLocal() as db:
        p = Person(name="Tech Lead", kind=PersonKind.BINI)
        db.add(p)
        db.commit()
        pid = str(p.id)

    # Toggle meal on person
    r_meal = signed_in.post(f"{API}/people/{pid}/meal")
    assert r_meal.status_code == 200
    assert r_meal.json()["meal_at"] is not None

    # Check hospitality summary
    summary = signed_in.get(f"{API}/hospitality/summary").json()
    assert summary["snacks_served"] == 1
    assert summary["crew_meals"] == 1
    # order_for = ceil((confirmed_guests + total_people) * 1.1)
    base = summary["confirmed_guests"] + summary["total_people"]
    import math
    assert summary["order_for"] == math.ceil(base * 1.1)


def test_parking_and_free_on_guest_delete(signed_in):
    g = signed_in.post(f"{API}/guests", json={"name": "Parking Guest", "group": "biz", "reply": "confirmed"}).json()
    gid = g["id"]

    # Assign parking slot A01
    assign = signed_in.post(
        f"{API}/parking/assign",
        json={"slot_code": "A01", "owner_type": "guest", "owner_id": gid, "vehicle_no": "TN 38 AB 1234"},
    )
    assert assign.status_code == 200
    assert assign.json()["slot_code"] == "A01"

    # Slot now shows in parking list
    p_list = signed_in.get(f"{API}/parking").json()
    slot_a01 = next(s for s in p_list["slots"] if s["slot_code"] == "A01")
    assert slot_a01["owner"]["name"] == "Parking Guest"

    # Conflicting assignment to another guest fails with 409 slot_taken
    g2 = signed_in.post(f"{API}/guests", json={"name": "Guest Two", "group": "biz"}).json()
    r_conflict = signed_in.post(
        f"{API}/parking/assign",
        json={"slot_code": "A01", "owner_type": "guest", "owner_id": g2["id"]},
    )
    assert r_conflict.status_code == 409
    assert r_conflict.json()["error"]["code"] == "slot_taken"

    # Delete guest frees their parking slot
    signed_in.delete(f"{API}/guests/{gid}")
    p_list2 = signed_in.get(f"{API}/parking").json()
    slot_freed = next(s for s in p_list2["slots"] if s["slot_code"] == "A01")
    assert slot_freed["owner_id"] is None
