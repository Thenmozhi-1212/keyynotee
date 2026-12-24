"""Database models for Keynote Event Desk.

Strict adherence to Keynote_Event_Backend_Guide.pdf Section 3:
- UUID primary keys
- created_at and updated_at on every table
- soft delete only for guests (deleted_at)
- Never store derived values (counts, totals, overdue, due date, kit need, capacity warning)
"""
from __future__ import annotations

import enum
import uuid
from datetime import date, datetime, time
from decimal import Decimal

from sqlalchemy import (
    JSON, Boolean, Date, DateTime, ForeignKey, Integer, Numeric, String, Text,
    Time, UniqueConstraint, Uuid,
)
from sqlalchemy import Enum as SAEnum
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from app.time_utils import utcnow

JSON_T = JSON().with_variant(JSONB(), "postgresql")


def pg_enum(cls: type[enum.Enum], name: str) -> SAEnum:
    return SAEnum(
        cls,
        name=name,
        native_enum=False,
        length=30,
        values_callable=lambda c: [m.value for m in c],
    )


class Group(str, enum.Enum):
    INF = "inf"  # influencer
    INT = "int"  # international influencer
    MOD = "mod"  # model
    BIZ = "biz"  # business
    FAM = "fam"  # family


class Diet(str, enum.Enum):
    VEG = "Veg"
    NON_VEG = "Non-veg"
    JAIN = "Jain"


class Reply(str, enum.Enum):
    CONFIRMED = "confirmed"
    PENDING = "pending"
    WAITLIST = "waitlist"
    DECLINED = "declined"


class Stage(str, enum.Enum):
    S1 = "s1"  # invitation
    S2 = "s2"  # pass
    S3 = "s3"  # reminder and location
    S4 = "s4"  # day-before with parking
    S5 = "s5"  # thanks


class ShowStatus(str, enum.Enum):
    NOT_STARTED = "not_started"
    READY = "ready"
    IN_PROGRESS = "in_progress"
    DONE = "done"
    SKIPPED = "skipped"


class PersonKind(str, enum.Enum):
    BINI = "BINI"
    INTERN = "Intern"
    VENDOR = "Vendor"


class Base(DeclarativeBase):
    pass


class Row:
    """Every table: UUID primary key plus created_at, updated_at, and version."""
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
    version: Mapped[int] = mapped_column(Integer, default=1)


class EventSettings(Row, Base):
    __tablename__ = "event_settings"  # exactly one row
    name: Mapped[str] = mapped_column(String(200), default="Wander With Food Launch")
    event_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    venue: Mapped[str | None] = mapped_column(String(300), nullable=True)
    hall_capacity: Mapped[int | None] = mapped_column(Integer, nullable=True)  # nullable by design
    parking_total: Mapped[int | None] = mapped_column(Integer, nullable=True)
    release_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    login_password_hash: Mapped[str] = mapped_column(String(300))
    session_epoch: Mapped[int] = mapped_column(Integer, default=0)  # increment to invalidate sessions
    sample_data: Mapped[bool] = mapped_column(Boolean, default=False)
    # Stage-check ticks (run of show)
    water: Mapped[bool] = mapped_column(Boolean, default=False)
    clicker: Mapped[bool] = mapped_column(Boolean, default=False)
    monitor: Mapped[bool] = mapped_column(Boolean, default=False)
    lapel: Mapped[bool] = mapped_column(Boolean, default=False)


class Guest(Row, Base):
    __tablename__ = "guests"
    group: Mapped[Group] = mapped_column(pg_enum(Group, "guest_group"))
    name: Mapped[str] = mapped_column(String(200))
    role: Mapped[str | None] = mapped_column(String(100), nullable=True)
    phone: Mapped[str | None] = mapped_column(String(40), nullable=True)
    instagram: Mapped[str | None] = mapped_column(String(100), nullable=True)
    followers: Mapped[int | None] = mapped_column(Integer, nullable=True)
    diet: Mapped[Diet] = mapped_column(pg_enum(Diet, "guest_diet"), default=Diet.VEG)
    reply: Mapped[Reply] = mapped_column(pg_enum(Reply, "guest_reply"), default=Reply.PENDING)
    pass_code: Mapped[str] = mapped_column(String(30), unique=True)  # W2F-<GROUP>-<nnn>
    seat_id: Mapped[str | None] = mapped_column(String(20), nullable=True)
    release_signed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    checked_in_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    snack_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    hamper_kit: Mapped[str | None] = mapped_column(String(10), nullable=True)
    hamper_issued_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    hamper_by: Mapped[str | None] = mapped_column(String(100), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    vehicle_type: Mapped[str | None] = mapped_column(String(10), nullable=True)
    vehicle_no: Mapped[str | None] = mapped_column(String(30), nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)  # soft delete


class GuestInviteStage(Row, Base):
    """A row exists only while the stage is ticked."""
    __tablename__ = "guest_invite_stages"
    __table_args__ = (UniqueConstraint("guest_id", "stage", name="uq_guest_invite_stage"),)
    guest_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("guests.id", ondelete="CASCADE"))
    stage: Mapped[Stage] = mapped_column(pg_enum(Stage, "invite_stage"))
    ticked_on: Mapped[date] = mapped_column(Date)


class MessageTemplate(Row, Base):
    __tablename__ = "message_templates"
    stage: Mapped[Stage] = mapped_column(pg_enum(Stage, "template_stage"), unique=True)
    body: Mapped[str] = mapped_column(Text)


class SeatingLayout(Row, Base):  # exactly one row
    __tablename__ = "seating_layout"
    items: Mapped[list] = mapped_column(JSON_T, default=list)  # ordered rows / walks / doors


class Division(Row, Base):
    __tablename__ = "divisions"
    name: Mapped[str] = mapped_column(String(100))


class Person(Row, Base):
    __tablename__ = "people"
    division_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("divisions.id", ondelete="SET NULL"), nullable=True)
    name: Mapped[str] = mapped_column(String(200))
    role: Mapped[str | None] = mapped_column(String(100), nullable=True)
    kind: Mapped[PersonKind] = mapped_column(pg_enum(PersonKind, "person_kind"), default=PersonKind.BINI)
    phone: Mapped[str | None] = mapped_column(String(40), nullable=True)
    call_time: Mapped[time | None] = mapped_column(Time, nullable=True)  # nullable, set after creation
    is_lead: Mapped[bool] = mapped_column(Boolean, default=False)
    is_deputy: Mapped[bool] = mapped_column(Boolean, default=False)
    arrived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    meal_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Vendor(Row, Base):
    __tablename__ = "vendors"
    category: Mapped[str | None] = mapped_column(String(100), nullable=True)
    name: Mapped[str] = mapped_column(String(200))
    contact: Mapped[str | None] = mapped_column(String(200), nullable=True)
    status: Mapped[str | None] = mapped_column(String(40), nullable=True)
    quote: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    call_time: Mapped[time | None] = mapped_column(Time, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


class Budget(Row, Base):  # exactly one row
    __tablename__ = "budget"
    total_amount: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)


class BudgetLine(Row, Base):
    __tablename__ = "budget_lines"
    name: Mapped[str] = mapped_column(String(200))
    planned: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)  # null excluded from sums
    paid: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)  # never pre-filled


class Task(Row, Base):
    __tablename__ = "tasks"
    title: Mapped[str] = mapped_column(String(300))
    area: Mapped[str | None] = mapped_column(String(100), nullable=True)
    due_offset_days: Mapped[int] = mapped_column(Integer, default=0)  # due = event_date - offset
    status: Mapped[str] = mapped_column(String(20), default="todo")
    priority: Mapped[str | None] = mapped_column(String(20), nullable=True)
    owner_person_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("people.id", ondelete="SET NULL"), nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)


class HamperKit(Row, Base):
    __tablename__ = "hamper_kits"
    code: Mapped[str] = mapped_column(String(10), unique=True)  # inf, int, biz, fam
    label: Mapped[str] = mapped_column(String(100))
    ordered: Mapped[int] = mapped_column(Integer, default=0)
    received: Mapped[int] = mapped_column(Integer, default=0)
    packed: Mapped[int] = mapped_column(Integer, default=0)


class HamperComponent(Row, Base):
    __tablename__ = "hamper_components"
    name: Mapped[str] = mapped_column(String(200))
    used_for: Mapped[str | None] = mapped_column(String(200), nullable=True)
    groups: Mapped[list] = mapped_column(JSON_T, default=list)  # list of group strings
    qty_per_person: Mapped[int] = mapped_column(Integer, default=1)
    got: Mapped[int] = mapped_column(Integer, default=0)


class RunOfShow(Row, Base):
    __tablename__ = "run_of_show"
    start_time: Mapped[time] = mapped_column(Time)
    length_min: Mapped[int] = mapped_column(Integer, default=5)
    segment: Mapped[str] = mapped_column(String(200))
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    owner_person_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("people.id", ondelete="SET NULL"), nullable=True)
    status: Mapped[ShowStatus] = mapped_column(pg_enum(ShowStatus, "show_status"), default=ShowStatus.NOT_STARTED)
    cue_screen: Mapped[str | None] = mapped_column(Text, nullable=True)
    cue_sound: Mapped[str | None] = mapped_column(Text, nullable=True)
    cue_light: Mapped[str | None] = mapped_column(Text, nullable=True)
    cue_camera: Mapped[str | None] = mapped_column(Text, nullable=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)


class KeynoteTimeItem(Row, Base):
    __tablename__ = "keynote_time_items"
    segment: Mapped[str] = mapped_column(String(200))
    minutes: Mapped[Decimal] = mapped_column(Numeric(6, 2), default=0)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)


class ContentPiece(Row, Base):
    __tablename__ = "content_pieces"
    name: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str | None] = mapped_column(String(50), nullable=True)
    status: Mapped[str | None] = mapped_column(String(40), nullable=True)
    owner: Mapped[str | None] = mapped_column(String(100), nullable=True)
    # deleting a segment sets run_of_show_id to NULL
    run_of_show_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("run_of_show.id", ondelete="SET NULL"), nullable=True)


class Camera(Row, Base):
    __tablename__ = "cameras"
    number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    position: Mapped[str | None] = mapped_column(String(100), nullable=True)
    framing: Mapped[str | None] = mapped_column(String(100), nullable=True)
    operator: Mapped[str | None] = mapped_column(String(100), nullable=True)
    card_status: Mapped[str | None] = mapped_column(String(40), nullable=True)


class Equipment(Row, Base):
    __tablename__ = "equipment"
    category: Mapped[str | None] = mapped_column(String(100), nullable=True)
    name: Mapped[str] = mapped_column(String(200))
    state: Mapped[str | None] = mapped_column(String(40), nullable=True)


class TechCheck(Row, Base):
    __tablename__ = "tech_checks"
    text: Mapped[str] = mapped_column(String(300))
    done: Mapped[bool] = mapped_column(Boolean, default=False)


class ParkingSlot(Row, Base):
    __tablename__ = "parking_slots"
    slot_code: Mapped[str] = mapped_column(String(20), unique=True)
    owner_type: Mapped[str | None] = mapped_column(String(10), nullable=True)  # guest or person
    owner_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    vehicle_no: Mapped[str | None] = mapped_column(String(30), nullable=True)


class Issue(Row, Base):
    __tablename__ = "issues"
    logged_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    severity: Mapped[str] = mapped_column(String(10), default="low")  # low, medium, high
    area: Mapped[str | None] = mapped_column(String(100), nullable=True)
    text: Mapped[str] = mapped_column(Text)
    owner: Mapped[str | None] = mapped_column(String(100), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="open")  # open, in_progress, resolved
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AfterItem(Row, Base):
    __tablename__ = "after_items"
    when_label: Mapped[str | None] = mapped_column(String(100), nullable=True)
    text: Mapped[str] = mapped_column(Text)
    owner: Mapped[str | None] = mapped_column(String(100), nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    done: Mapped[bool] = mapped_column(Boolean, default=False)


class AuditLog(Row, Base):
    """Audit log row.
    Records every sensitive write.
    changed_fields holds field NAMES only. Never store passwords or phone numbers.
    """
    __tablename__ = "audit_log"
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    session_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    actor: Mapped[str | None] = mapped_column(String(60), nullable=True)  # device label
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    page: Mapped[str | None] = mapped_column(String(50), nullable=True)
    action: Mapped[str] = mapped_column(String(60))
    entity: Mapped[str | None] = mapped_column(String(50), nullable=True)
    entity_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    changed_fields: Mapped[list | None] = mapped_column(JSON_T, nullable=True)
    before: Mapped[dict | None] = mapped_column(JSON_T, nullable=True)
    after: Mapped[dict | None] = mapped_column(JSON_T, nullable=True)
