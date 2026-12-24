from tests.conftest import API


def test_invite_stages_tick_untick_and_tick_all(signed_in):
    # Create two guests
    g1 = signed_in.post(f"{API}/guests", json={"name": "Aarav One", "group": "inf"}).json()
    g2 = signed_in.post(f"{API}/guests", json={"name": "Meena Two", "group": "inf"}).json()

    # Tick s1 for g1
    t1 = signed_in.put(f"{API}/guests/{g1['id']}/invite-stages/s1", json={"ticked": True})
    assert t1.status_code == 200
    assert t1.json()["ticked"] is True
    assert t1.json()["ticked_on"] is not None

    # Idempotent re-tick s1 for g1
    t1_rep = signed_in.put(f"{API}/guests/{g1['id']}/invite-stages/s1", json={"ticked": True})
    assert t1_rep.status_code == 200

    # Invitations list shows s1 date for g1, null for g2
    invs = signed_in.get(f"{API}/invitations").json()
    assert invs["stage_totals"]["s1"] == 1

    # Tick all s1
    r_all = signed_in.post(f"{API}/invitations/tick-all", json={"stage": "s1"})
    assert r_all.status_code == 200
    assert r_all.json()["ticked"] == 1  # only g2 needed tick!

    invs2 = signed_in.get(f"{API}/invitations").json()
    assert invs2["stage_totals"]["s1"] == 2

    # Untick s1 for g1
    untick = signed_in.put(f"{API}/guests/{g1['id']}/invite-stages/s1", json={"ticked": False})
    assert untick.status_code == 200
    assert untick.json()["ticked"] is False

    invs3 = signed_in.get(f"{API}/invitations").json()
    assert invs3["stage_totals"]["s1"] == 1


def test_template_edit_reset_and_placeholders(signed_in):
    # Edit template for s1
    signed_in.put(f"{API}/message-templates/s1", json={"body": "Hello {name}! Join us at {location} on {date}. RSVP: {link}. Your slot: {parking}."})

    # Create guest
    g = signed_in.post(f"{API}/guests", json={"name": "Karthik Raja", "group": "biz"}).json()

    msg = signed_in.get(f"{API}/guests/{g['id']}/message/s1").json()
    assert msg["placeholders"]["name"] == "Karthik"
    assert "Hello Karthik!" in msg["body"]
    assert "a slot will be shared at the gate" in msg["body"]

    # Reset template restores seeded default
    reset_r = signed_in.post(f"{API}/message-templates/s1/reset")
    assert reset_r.status_code == 200
    assert "Please confirm here: {link}" in reset_r.json()["body"]
