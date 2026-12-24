from datetime import date, datetime, time, timezone
from zoneinfo import ZoneInfo

IST = ZoneInfo("Asia/Kolkata")


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def format_ist(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(IST).isoformat()


def format_time(t: time | None) -> str | None:
    if t is None:
        return None
    return t.strftime("%H:%M")


def parse_time(val: str | time | None) -> time | None:
    if val is None or val == "":
        return None
    if isinstance(val, time):
        return val
    parts = val.strip().split(":")
    return time(int(parts[0]), int(parts[1]))


def parse_date(val: str | date | None) -> date | None:
    if val is None or val == "":
        return None
    if isinstance(val, date):
        return val
    return date.fromisoformat(val.strip())


def current_ist_now() -> datetime:
    return datetime.now(IST)


def current_ist_time() -> time:
    now = current_ist_now()
    return time(now.hour, now.minute)


def to_ist(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(IST)


def current_ist_date() -> date:
    return current_ist_now().date()
