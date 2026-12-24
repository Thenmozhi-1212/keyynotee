"""Bootstrap initial data on system startup."""
from datetime import date
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import hash_password
from app.config import settings
from app.models import (
    Budget, EventSettings, HamperKit, MessageTemplate, SeatingLayout, Stage,
)

DEFAULT_TEMPLATES = {
    Stage.S1: "Hi {name}, you are invited to {date} at {location}. Please confirm here: {link}",
    Stage.S2: "Hi {name}, your pass for {date} at {location} is ready. Keep it handy for entry.",
    Stage.S3: "Hi {name}, a reminder: {date} at {location}. We look forward to seeing you.",
    Stage.S4: "Hi {name}, see you tomorrow at {location}. Parking: {parking}.",
    Stage.S5: "Hi {name}, thank you for joining us on {date}. It meant a lot.",
}

DEFAULT_KITS = [
    ("inf", "Influencer and model hamper", 60),
    ("int", "Intern kit", 24),
    ("biz", "Business thank-you box", 20),
    ("fam", "Friends and family gift", 12),
]


def ensure_bootstrap(db: Session) -> None:
    # 1. EventSettings
    ev = db.scalar(select(EventSettings).limit(1))
    if ev is None:
        db.add(
            EventSettings(
                name="Wander With Food Launch",
                event_date=date(2026, 11, 14),
                venue="Broadway Cinemas, Coimbatore",
                hall_capacity=None,
                parking_total=44,
                login_password_hash=hash_password(settings.initial_password),
            )
        )

    # 2. SeatingLayout (starts blank)
    layout = db.scalar(select(SeatingLayout).limit(1))
    if layout is None:
        db.add(SeatingLayout(items=[]))

    # 3. Budget (starts with null total)
    b = db.scalar(select(Budget).limit(1))
    if b is None:
        db.add(Budget(total_amount=None))

    # 4. Message Templates
    have_templates = set(db.scalars(select(MessageTemplate.stage)))
    for stage, body in DEFAULT_TEMPLATES.items():
        if stage not in have_templates:
            db.add(MessageTemplate(stage=stage, body=body))

    # 5. Hamper Kits
    have_kits = set(db.scalars(select(HamperKit.code)))
    for code, label, ordered in DEFAULT_KITS:
        if code not in have_kits:
            db.add(HamperKit(code=code, label=label, ordered=ordered, received=0, packed=0))

    db.commit()
