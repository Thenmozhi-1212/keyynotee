"""Demo sample data seeder and cleaner.

Populates realistic sample data matching the demo dashboard and Launch Event Plan.
Cleans sample data while strictly preserving event settings, message templates,
seating layout, and shared login credentials.
"""
from __future__ import annotations

from datetime import date, time
from decimal import Decimal

from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from app.models import (
    AfterItem, Budget, BudgetLine, Camera, ContentPiece, Diet, Division,
    Equipment, EventSettings, Group, Guest, GuestInviteStage, HamperComponent,
    HamperKit, Issue, KeynoteTimeItem, ParkingSlot, Person, PersonKind, Reply,
    RunOfShow, ShowStatus, Stage, Task, TechCheck, Vendor,
)


def clear_sample_data(db: Session) -> None:
    """Empties guests, stages, hampers issued, seating assignments, run of show,
    content, cameras, equipment, tech, budget lines, issues, and after items.
    Preserves event settings, message templates, seating layout, and shared login.
    """
    db.execute(delete(GuestInviteStage))
    db.execute(delete(Guest))
    db.execute(delete(RunOfShow))
    db.execute(delete(KeynoteTimeItem))
    db.execute(delete(ContentPiece))
    db.execute(delete(Camera))
    db.execute(delete(Equipment))
    db.execute(delete(TechCheck))
    db.execute(delete(BudgetLine))
    db.execute(delete(Issue))
    db.execute(delete(AfterItem))
    db.execute(delete(ParkingSlot))
    db.execute(delete(Task))
    db.execute(delete(Person))
    db.execute(delete(Division))
    db.execute(delete(Vendor))
    db.execute(delete(HamperComponent))

    # Reset HamperKit counts to 0 (keep kit definitions)
    db.execute(update(HamperKit).values(received=0, packed=0))

    # Reset budget total
    b = db.scalar(select(Budget).limit(1))
    if b:
        b.total_amount = None

    # Reset stage checks in event_settings
    ev = db.scalar(select(EventSettings).limit(1))
    if ev:
        ev.water = False
        ev.clicker = False
        ev.monitor = False
        ev.lapel = False


def seed_demo_data(db: Session) -> None:
    """Populates realistic demo seed data."""
    # 1. Divisions
    divisions_data = [
        ("lead", "Event leadership"),
        ("reg", "Registration and seating"),
        ("ush", "Hall ushers"),
        ("stage", "Stage and screen"),
        ("emcee", "Emcee"),
        ("desk", "Founding Program help desk"),
        ("cam", "Cameras and recording"),
        ("photo", "Photography"),
        ("snl", "Sound and lights"),
        ("hosp", "Hospitality and hampers"),
        ("tech", "Tech standby"),
        ("care", "Guest care and safety"),
    ]
    div_objs = {}
    for code, name in divisions_data:
        d = Division(name=name)
        db.add(d)
        db.flush()
        div_objs[code] = d

    # 2. People (Team)
    people_data = [
        ("Aarav Raman", "lead", "Event producer (calls every cue)", PersonKind.BINI, "9840100001", time(14, 0), True, False),
        ("Divya Subramani", "lead", "Assistant producer and runner", PersonKind.BINI, "9840100002", time(14, 0), False, True),
        ("Karthik Krishnan", "reg", "QR check-in", PersonKind.BINI, "9840100003", time(15, 15), True, False),
        ("Meena Iyer", "reg", "Seat allotment", PersonKind.BINI, "9840100004", time(15, 15), False, False),
        ("Sanjay Nair", "ush", "Usher lead", PersonKind.INTERN, "9840100005", time(15, 15), True, False),
        ("Priya Pillai", "stage", "Stage manager", PersonKind.BINI, "9840100006", time(14, 30), True, False),
        ("Vignesh Rajan", "emcee", "Emcee", PersonKind.BINI, "9840100007", time(15, 30), True, False),
        ("Harini Kumar", "desk", "Developer lead", PersonKind.BINI, "9840100008", time(15, 30), True, False),
        ("Arjun Selvam", "hosp", "Snack coordinator", PersonKind.BINI, "9840100009", time(15, 0), True, False),
        ("Nandhini Murugan", "hosp", "Hamper desk lead", PersonKind.BINI, "9840100010", time(15, 0), False, False),
        ("Rohit Menon", "tech", "Developer (backend)", PersonKind.BINI, "9840100011", time(14, 30), True, False),
    ]
    people_objs = []
    for name, div_code, role, kind, phone, call_t, is_l, is_d in people_data:
        p = Person(
            name=name,
            division_id=div_objs[div_code].id,
            role=role,
            kind=kind,
            phone=phone,
            call_time=call_t,
            is_lead=is_l,
            is_deputy=is_d,
        )
        db.add(p)
        db.flush()
        people_objs.append(p)

    lead_person_id = people_objs[0].id

    # 3. Vendors
    vendors_data = [
        ("Broadway Cinemas, Coimbatore", "Venue", "Venue Enquiry", Decimal("150000"), time(14, 0), "Hall 2:30 to 9:00 PM. Confirm capacity and stage setup."),
        ("Studio Visuals Crew", "Cameras and recording", "Booked", Decimal("85000"), time(14, 30), "5 operators, director, data wrangler."),
        ("Acoustic Pro Coimbatore", "Sound and lights", "Booked", Decimal("50000"), time(14, 30), "3 lapel mics, 2 roaming handhelds."),
        ("Sparkle Moments Photography", "Photography", "Booked", Decimal("35000"), time(15, 0), "2 photographers, instant prints."),
        ("Crafted Hampers Co", "Hampers and printing", "Quoted", Decimal("95000"), None, "60 influencer totes, 24 intern kits."),
        ("Annapoorna Catering", "Snacks and catering", "Booked", Decimal("40000"), time(15, 30), "Snacks and tea/coffee for 120 guests at 5:30 PM."),
    ]
    for name, cat, status, quote, call_t, notes in vendors_data:
        v = Vendor(
            name=name,
            category=cat,
            status=status,
            quote=quote,
            call_time=call_t,
            notes=notes,
        )
        db.add(v)

    # 4. Budget
    b = db.scalar(select(Budget).limit(1))
    if b:
        b.total_amount = Decimal("500000")
    else:
        db.add(Budget(total_amount=Decimal("500000")))

    budget_lines_data = [
        ("Venue (Broadway Cinemas)", Decimal("150000"), Decimal("50000"), "Hall 2:30 to 9:00 PM; advance paid"),
        ("Cameras and recording", Decimal("85000"), Decimal("20000"), "Crew of 8 plus kit"),
        ("Sound and lights", Decimal("50000"), None, "Crew of 3 plus equipment"),
        ("Photography", Decimal("35000"), None, "2 photographers"),
        ("Hampers and printing", Decimal("95000"), Decimal("95000"), "Planning estimate fully paid"),
        ("Snacks and catering", Decimal("40000"), None, "Snacks for 120 at 5:30 PM"),
        ("Stage dressing and branding", Decimal("25000"), Decimal("10000"), "Photo wall and signage"),
    ]
    for name, planned, paid, note in budget_lines_data:
        db.add(BudgetLine(name=name, planned=planned, paid=paid, note=note))

    # 5. Run of Show
    ros_data = [
        (time(14, 30), 60, "Crew load-in: cameras, sound, lights, screen playout", "Needs Broadway access", ShowStatus.NOT_STARTED, lead_person_id),
        (time(15, 30), 25, "Tech run: intro video, animations, mic check", "Run cue sheet end-to-end", ShowStatus.NOT_STARTED, lead_person_id),
        (time(15, 55), 5, "Team briefing, everyone at their station", "All division leads", ShowStatus.NOT_STARTED, lead_person_id),
        (time(16, 0), 30, "Guests arrive: QR pass scan, seat allotment, badge", "Lobby desk and ushers", ShowStatus.NOT_STARTED, people_objs[2].id),
        (time(16, 30), 5, "Seating complete, doors soft-close", "Ushers guide late guests to back", ShowStatus.NOT_STARTED, people_objs[4].id),
        (time(16, 35), 12, "Business journey documentary", "Lights dim, master wide camera on", ShowStatus.NOT_STARTED, people_objs[5].id),
        (time(16, 47), 5, "Founder welcome: event summary, etiquette", "Roaming mic ready", ShowStatus.NOT_STARTED, lead_person_id),
        (time(16, 52), 5, "Founder costume change", "Clap marker at 4:55 for video editor", ShowStatus.NOT_STARTED, lead_person_id),
        (time(16, 57), 3, "App intro video", "Playout laptop 1", ShowStatus.NOT_STARTED, people_objs[5].id),
        (time(17, 0), 25, "Keynote 1: Wander With Food Launch", "Lapel mic active, clicker in hand", ShowStatus.NOT_STARTED, lead_person_id),
        (time(17, 25), 5, "Closing call to download app", "End card displayed", ShowStatus.NOT_STARTED, lead_person_id),
        (time(17, 30), 30, "Break: snacks, app-download help desk", "Hospitality servers at lobby", ShowStatus.NOT_STARTED, people_objs[8].id),
        (time(18, 0), 20, "Keynote 2: Campaigns Portal & Founding Program", "Demo portal with large fonts", ShowStatus.NOT_STARTED, lead_person_id),
        (time(18, 20), 40, "Registration desk, photo session, gift hampers", "Parallel queues at lobby", ShowStatus.NOT_STARTED, people_objs[9].id),
        (time(19, 0), 10, "Thanks and close", "Emcee wrap-up", ShowStatus.NOT_STARTED, people_objs[6].id),
    ]
    ros_objs = []
    for idx, (st, lm, seg, note, stat, owner_id) in enumerate(ros_data):
        r = RunOfShow(
            start_time=st,
            length_min=lm,
            segment=seg,
            note=note,
            status=stat,
            owner_person_id=owner_id,
            sort_order=idx,
        )
        db.add(r)
        db.flush()
        ros_objs.append(r)

    # Keynote Time Items
    kti_data = [
        ("The Story Behind W2F", Decimal("4.0"), 0),
        ("Smart Menu & Spotlight", Decimal("6.0"), 1),
        ("Explore by Vibe & Booking", Decimal("5.0"), 2),
        ("Travel Mode & Perks", Decimal("4.0"), 3),
        ("Founding Members Announcement", Decimal("3.0"), 4),
    ]
    for seg, mins, so in kti_data:
        db.add(KeynoteTimeItem(segment=seg, minutes=mins, sort_order=so))

    # 6. Content Pieces
    content_data = [
        ("12-minute documentary cut", "Video", ros_objs[5].id, "Editor Team", "done"),
        ("3-minute app intro video", "Video", ros_objs[8].id, "Motion Studio", "done"),
        ("Arrival teaser loop", "Loop", ros_objs[3].id, "Design Lead", "done"),
        ("Smart Menu animation", "Animation", ros_objs[9].id, "Animator", "in_progress"),
        ("Spotlight animation", "Animation", ros_objs[9].id, "Animator", "todo"),
        ("Campaigns Portal demo slides", "Slides", ros_objs[12].id, "Founder", "in_progress"),
        ("End card with app QR link", "Edit", ros_objs[10].id, "Design Lead", "todo"),
    ]
    for name, kind, seg_id, owner, status in content_data:
        db.add(ContentPiece(name=name, kind=kind, run_of_show_id=seg_id, owner=owner, status=status))

    # 7. Cameras & Equipment & Tech Checks
    cameras_data = [
        (1, "Master wide", "Rear centre, control-desk riser", "Whole stage and screen", "Vendor Lead", "Recording"),
        (2, "Speaker medium", "Front left 20 deg", "Waist-up on speaker", "Cam Op 2", "Recording"),
        (3, "Speaker close", "Front right 20 deg", "Chest-up close", "Cam Op 3", "Standby"),
        (4, "Audience reactions", "Front aisle gimbal", "Audience cuts", "Cam Op 4", "Standby"),
    ]
    for num, name, pos, fram, op, cs in cameras_data:
        db.add(Camera(number=num, name=name, position=pos, framing=fram, operator=op, card_status=cs))

    equipment_data = [
        ("Cameras", "5 4K cinema cameras with spare batteries", "Ready"),
        ("Cameras", "Tripods, gimbals, risers", "Ready"),
        ("Sound", "2 wireless lapel mics, 2 roaming handhelds", "Tested"),
        ("Sound", "Confidence monitor and clicker", "Tested"),
        ("Screen", "Playout laptop and backup laptop", "Ready"),
        ("Desk", "4 QR scanning tablets and chargers", "Ready"),
        ("Safety", "First-aid kit and emergency contact card", "Ready"),
    ]
    for cat, name, state in equipment_data:
        db.add(Equipment(category=cat, name=name, state=state))

    tech_data = [
        ("Intro video plays full screen with crystal audio", True),
        ("Keynote animations play and advance smoothly", True),
        ("QR slides scan from the very back row of the hall", False),
        ("Lapel mic, spare mic, and both handhelds checked", True),
        ("Wi-Fi tested with 50 simultaneous devices", False),
    ]
    for text, done in tech_data:
        db.add(TechCheck(text=text, done=done))

    # 8. Tasks
    tasks_data = [
        ("Get the written quote from Broadway Cinemas", "ven", 24, "done", "High", lead_person_id, "Hall 2:30 to 9:00 PM"),
        ("Confirm hall capacity, then fix guest numbers", "ven", 24, "done", "High", lead_person_id, "120 seats capacity confirmed"),
        ("Confirm laptop HDMI input and cinema projector ratio", "ven", 21, "done", "High", people_objs[5].id, "16:9 4K projection"),
        ("Book sound and lights vendor", "vnd", 21, "done", "High", lead_person_id, None),
        ("Score and shortlist influencers (7+ score)", "inv", 20, "done", "High", people_objs[2].id, "47 influencers shortlisted"),
        ("Build RSVP form and test registration flow", "inv", 18, "done", "High", people_objs[7].id, None),
        ("Design digital invitation pass and parking map", "inv", 16, "done", "Medium", people_objs[2].id, None),
        ("Send invitations to all groups", "inv", 14, "done", "High", people_objs[2].id, None),
        ("Order hampers, totes, and printing materials", "hos", 18, "in_progress", "High", people_objs[9].id, "Awaiting final batch"),
        ("Pack and label hampers by guest name", "hos", 3, "todo", "High", people_objs[9].id, None),
        ("Load-test backend for 100 simultaneous sign-ups", "app", 7, "blocked", "High", people_objs[10].id, "Blocked on server provisioning"),
        ("Short links and QR codes tested from back row", "app", 5, "todo", "High", people_objs[7].id, None),
    ]
    for title, area, offset, status, prio, owner_id, note in tasks_data:
        db.add(Task(title=title, area=area, due_offset_days=offset, status=status, priority=prio, owner_person_id=owner_id, note=note))

    # 9. Hamper Components
    components_data = [
        ("Branded yellow-and-black tote", "Influencer", ["inf", "mod"], 1, 60),
        ("Creator phone tripod & ring light", "Influencer", ["inf", "mod"], 1, 55),
        ("Coimbatore & Nilgiri treats box", "All guests", ["inf", "int", "mod", "biz", "fam"], 1, 100),
        ("Printed Founding Member card", "VIP", ["inf", "int", "biz"], 1, 80),
        ("Dining vouchers (2 per guest)", "Influencer", ["inf", "mod"], 2, 90),
    ]
    for name, uf, grps, qpp, got in components_data:
        db.add(HamperComponent(name=name, used_for=uf, groups=grps, qty_per_person=qpp, got=got))

    # Update HamperKit stock
    inf_kit = db.scalar(select(HamperKit).where(HamperKit.code == "inf"))
    if inf_kit:
        inf_kit.received = 60
        inf_kit.packed = 50

    # 10. Sample Guests
    sample_guests = [
        ("Kavya Ramesh", Group.INF, "Food Creator", "9840111001", "kavyabytes", 45000, Diet.VEG, Reply.CONFIRMED, "W2F-INF-001"),
        ("Surya Prakash", Group.INF, "Lifestyle Influencer", "9840111002", "suryalife", 82000, Diet.NON_VEG, Reply.CONFIRMED, "W2F-INF-002"),
        ("Lakshmi Shankar", Group.INF, "Travel Blogger", "9840111003", "lakshmitravels", 31000, Diet.JAIN, Reply.CONFIRMED, "W2F-INF-003"),
        ("Ashwin Ravi", Group.INF, "Foodie & Reviewer", "9840111004", "ashwin_eats", 15000, Diet.NON_VEG, Reply.PENDING, "W2F-INF-004"),
        ("Swetha Mohan", Group.INF, "Chef & Creator", "9840111005", "chefswetha", 67000, Diet.VEG, Reply.CONFIRMED, "W2F-INF-005"),
        ("Pranav Velu", Group.INT, "International Critic", "9840112001", "pranav_world", 120000, Diet.NON_VEG, Reply.CONFIRMED, "W2F-INT-001"),
        ("Ishita Arun", Group.INT, "Global Gourmet", "9840112002", "ishitafood", 95000, Diet.VEG, Reply.CONFIRMED, "W2F-INT-002"),
        ("Dinesh Balan", Group.MOD, "Model", "9840113001", "dinesh_model", 54000, Diet.VEG, Reply.CONFIRMED, "W2F-MOD-001"),
        ("Anjali Joseph", Group.MOD, "Model", "9840113002", "anjali_j", 73000, Diet.NON_VEG, Reply.CONFIRMED, "W2F-MOD-002"),
        ("Gokul Thomas", Group.BIZ, "Restaurant Partner", "9840114001", "gokul_grill", 5000, Diet.NON_VEG, Reply.CONFIRMED, "W2F-BIZ-001"),
        ("Revathi Khan", Group.BIZ, "Media Editor", "9840114002", "revathikhan", 18000, Diet.VEG, Reply.CONFIRMED, "W2F-BIZ-002"),
        ("Manoj Sharma", Group.FAM, "VIP Guest", "9840115001", None, 0, Diet.VEG, Reply.CONFIRMED, "W2F-FAM-001"),
    ]
    for name, grp, role, ph, insta, folls, diet, rep, pcode in sample_guests:
        g = Guest(
            name=name,
            group=grp,
            role="Model" if grp == Group.MOD else role,
            phone=ph,
            instagram=insta,
            followers=folls,
            diet=diet,
            reply=rep,
            pass_code=pcode,
        )
        db.add(g)

    # 11. Issues
    db.add(Issue(text="Wi-Fi coverage drops in lobby corner near registration desk", area="venue", severity="medium", owner="Network Tech", status="open"))
    db.add(Issue(text="Broadway Cinema management asked for updated insurance policy", area="legal", severity="high", owner="Producer", status="in_progress"))

    # 12. After Items
    db.add(AfterItem(text="Settle final invoice with Broadway Cinemas", when_label="T+1", owner="Producer", done=False))
    db.add(AfterItem(text="Publish high-resolution photo gallery for influencers", when_label="T+3", owner="Design Lead", done=False))
    db.add(AfterItem(text="Distribute leftover hamper kits to partner charities", when_label="T+7", owner="Hospitality Lead", done=False))

    db.commit()
