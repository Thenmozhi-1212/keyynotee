# Keynote Event Desk - Backend API

Backend API for the "Keynote Event Desk", an internal event operations system designed for staff managing the *Wander With Food* launch event at Broadway Cinemas, Coimbatore.

The backend replaces the demo's `localStorage` state layer with a relational database, server-enforced business rules, audit logging, compare-and-set concurrency, and PDF pass generation.

---

## 1. Tech Stack

- **Runtime**: Python 3.11 / 3.12
- **Framework**: FastAPI + Uvicorn
- **Database**: PostgreSQL (psycopg 3 binary driver) or SQLite for local development / testing
- **ORM**: SQLAlchemy 2.x (`Base.metadata.create_all` on startup, no Alembic)
- **Security**: `argon2-cffi` for password hashing, `itsdangerous` for signed sliding session cookies
- **Document Generation**: `reportlab` + `qrcode` (Pillow) for A5 branded pass PDFs with QR codes
- **Testing**: `pytest` + `httpx`

---

## 2. Getting Started

### Prerequisites

- Python 3.11 or 3.12
- Docker (optional, for running PostgreSQL locally)

### Installation

1. **Clone or enter the project directory**:
   ```bash
   cd keynote-main
   ```

2. **Create and activate a virtual environment**:
   ```bash
   # Windows (PowerShell)
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1

   # Linux / macOS
   python3 -m venv .venv
   source .venv/bin/activate
   ```

3. **Install dependencies**:
   ```bash
   pip install -r requirements.txt
   ```

4. **Configure Environment Variables**:
   Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```

   Default configuration in `.env`:
   ```env
   # PostgreSQL database connection (or sqlite+pysqlite:///./keynote.db for local dev)
   DATABASE_URL=sqlite+pysqlite:///./keynote.db
   SECRET_KEY=change-this-to-a-secure-random-secret-key-32bytes
   INITIAL_PASSWORD=keynote-demo-2026
   COOKIE_SECURE=false
   SESSION_HOURS=12
   ALLOW_RESET_SAMPLE_DATA=true
   ```

5. **(Optional) Run PostgreSQL via Docker**:
   ```bash
   docker compose up -d
   ```
   Then set `DATABASE_URL=postgresql+psycopg://keynote:keynote-dev@localhost:5432/keynote` in `.env`.

---

## 3. Running the Server

Start the development server with Uvicorn:

```bash
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

The API will be accessible at:
- **API Base**: `http://localhost:8000/api/v1`
- **Interactive OpenAPI Docs**: `http://localhost:8000/docs`
- **Health check**: `http://localhost:8000/health`

---

## 4. Running the Tests

Run the full pytest suite:

```bash
pytest -v tests
```

To run a specific test suite:
```bash
pytest -v tests/test_auth.py
pytest -v tests/test_checkin_seating.py
pytest -v tests/test_guests.py
pytest -v tests/test_invitations.py
pytest -v tests/test_hampers_hospitality_parking.py
pytest -v tests/test_ops_pages.py
pytest -v tests/test_run_of_show_production.py
pytest -v tests/test_overview_admin_audit.py
```

---

## 5. Architectural Principles & Rules

1. **One Shared Login**: Single credential for event staff. No roles or per-user permissions.
2. **Warn, Never Block**: Capacity overflow returns `{warnings: [{"code": "capacity_exceeded", "confirmed": N, "capacity": C}]}` with HTTP 200. Writes are never rejected for capacity.
3. **No Hard-Coded Totals**: Counts, totals, overdue flags, and seating occupancy are computed dynamically from database rows.
4. **Server-Enforced Seating Gate**: Allotting a seat requires:
   - Guest `reply == "confirmed"`
   - Guest `checked_in_at` is set
   - Guest `release_signed_at` is set
   - Seat exists in layout and is not occupied by another guest
   Failures return HTTP 409 with specific codes (`not_confirmed`, `not_checked_in`, `release_missing`, `no_such_seat`, `seat_taken`).
5. **Idempotency & Concurrency**:
   - Double-tapping check-in, snack, or hamper issue returns the existing state without creating duplicate records.
   - Compare-and-set updates prevent race conditions across multiple tablet devices.
   - `If-Match` optimistic locking with `version` returns HTTP 412 on stale updates.
6. **Strict Privacy in Auditing**: Phone numbers and passwords are never logged; audit rows record field names only.

---

## 6. Detailed Architecture Documentation

For a comprehensive explanation of every module, endpoint, business rule, and Section 10 checklist mapping, please read:
- [`docs/BUILD_EXPLANATION.md`](docs/BUILD_EXPLANATION.md)
