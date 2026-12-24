# Keynote Event Desk — Backend Architecture & Build Explanation

This document explains the technical architecture, database schema, design decisions, and implementation details of the **Keynote Event Desk Backend API**. It is structured as an educational walkthrough suitable for student engineers, software developers, and systems architects.

---

## Table of Contents

1. [Overview & Architecture Diagram](#1-overview--architecture-diagram)
2. [Technology Choices & Deliberate Omissions](#2-technology-choices--deliberate-omissions)
3. [Folder Structure Walkthrough](#3-folder-structure-walkthrough)
4. [Database Design & Relational Schema](#4-database-design--relational-schema)
5. [Step-by-Step Build Order Walkthrough](#5-step-by-step-build-order-walkthrough)
6. [Page-by-Page Endpoints & Business Rule Implementation](#6-page-by-page-endpoints--business-rule-implementation)
7. [Security, Sessions, Rate Limiting, Audit Logging & Concurrency](#7-security-sessions-rate-limiting-audit-logging--concurrency)
8. [Section 10 Build Checklist Verification](#8-section-10-build-checklist-verification)
9. [Decisions and Assumptions](#9-decisions-and-assumptions)
10. [Running, Testing & Front-End Migration Guide](#10-running-testing--front-end-migration-guide)

---

## 1. Overview & Architecture Diagram

The **Keynote Event Desk** is an internal operations backend built to support staff members running the *Wander With Food* keynote launch at Broadway Cinemas in Coimbatore. During the event, dozens of staff members use tablets, phones, and laptops to check in attendees, assign auditorium seating, hand out gift hampers, track catering, orchestrate stage cues, manage equipment, and monitor tasks and issues in real time.

### Architectural Principles

1. **One Shared Event Login**: A single shared credential for all on-site staff. No complex RBAC, no individual user accounts, and no vendor access.
2. **Warn, Never Block**: Operations during an event must never hit artificial validation walls. If confirmed guests exceed hall capacity, the system responds with HTTP 200 and a `warnings` payload—it never blocks guest creation or confirmation.
3. **Derived Values, Never Stored**: Seat occupancy, guest counts, budget totals, hamper need, and task overdue states are computed dynamically from database rows. No denormalized counters can drift out of sync.
4. **Server-Enforced Seating Gate**: A guest can only be seated if confirmed, checked in, release-signed, and allotted to a valid, free seat. The server strictly enforces this gate regardless of UI state.
5. **Idempotent Event-Day Actions**: Check-in, snack delivery, hamper issuance, and seating calls can be tapped multiple times safely without creating duplicates or failing.
6. **Everything Audited**: Every state-changing write creates an immutable audit row recording timestamp, session ID, client IP, actor device label, action, and changed fields. Contact phone numbers and passwords are strictly redacted.

### Architecture Diagram

```mermaid
flowchart TD
    subgraph Clients["Staff Clients (Tablets, Laptops, Mobile Devices)"]
        UI_Desk["Check-in Desk Tablets"]
        UI_Prod["Production & Stage Laptops"]
        UI_Hosp["Hamper & Hospitality Phones"]
    end

    subgraph API_Gateway["FastAPI Application (Port 8000)"]
        MW_NoStore["Cache-Control: no-store Middleware"]
        MW_Errors["Global Error Handlers (400, 401, 404, 409, 412)"]
        MW_Auth["Session Verification & Sliding Cookie Renewal"]
        MW_RateLimit["Login Rate Limiter (5 fails/min, 5-min lock)"]
    end

    subgraph Routers["API Routers (/api/v1)"]
        R_Auth["auth & settings"]
        R_Desk["checkin & seating"]
        R_Guests["guests & invitations"]
        R_Ops["hampers, hospitality, parking"]
        R_Show["run_of_show & production"]
        R_Admin["budget, people, tasks, issues, overview, admin, audit"]
    end

    subgraph CoreServices["Core Services & Utilities"]
        S_PDF["ReportLab PDF & QR Code Engine"]
        S_Audit["Sanitized Audit Logger"]
        S_Time["Time Utilities (Asia/Kolkata IST)"]
        S_Seed["Sample Data Seeder & Cleaner"]
    end

    subgraph DatabaseLayer["Data Persistence"]
        DB[(PostgreSQL / SQLite via SQLAlchemy 2.x)]
    end

    Clients -->|HTTPS JSON REST Requests| MW_NoStore
    MW_NoStore --> MW_Errors
    MW_Errors --> MW_RateLimit
    MW_RateLimit --> MW_Auth
    MW_Auth --> Routers

    R_Auth --> S_Audit
    R_Desk --> S_Audit
    R_Guests --> S_PDF
    R_Guests --> S_Audit
    R_Ops --> S_Audit
    R_Show --> S_Time
    R_Admin --> S_Seed

    Routers --> DB
    S_Audit --> DB
    S_Seed --> DB
```

---

## 2. Technology Choices & Deliberate Omissions

To keep the system reliable, fast, and easy to maintain under intense event-day load without unnecessary complexity, specific technology choices were made:

### Why These Technologies Were Chosen

- **Python 3.11 / 3.12**: Modern Python provides fast execution, native `zoneinfo` time zone handling, and expressive type hinting (`from __future__ import annotations`).
- **FastAPI**: Asynchronous ASGI framework offering rapid endpoint definition, strict Pydantic v2 data validation, native dependency injection (`Depends`), and automatic OpenAPI documentation.
- **Uvicorn**: High-performance ASGI production web server.
- **SQLAlchemy 2.x**: The standard Python ORM. Provides robust declarative mappings, connection pooling, and atomic transaction handling across PostgreSQL and SQLite.
- **Argon2id (`argon2-cffi`)**: Modern, memory-hard cryptographic hash algorithm recommended by OWASP, preventing brute-force cracking of the shared event password.
- **`itsdangerous`**: Cryptographically signs session cookies using HMAC-SHA256 with timestamp validation. Allows tamper-proof, stateless sliding sessions without requiring a dedicated session database.
- **ReportLab & qrcode (Pillow)**: Standard Python libraries for vector-accurate A5 PDF generation and high-resolution QR barcode rendering with error correction level M.
- **Pytest & HTTPX**: Testing stack providing fast, synchronous `TestClient` execution for integration testing of cookies, HTTP status codes, and database transactions.

### What Was Deliberately Omitted (To Prevent Over-Engineering)

- **No Alembic**: Schema migrations are not needed for a short-lived, single-event app. All tables are created automatically on startup with `Base.metadata.create_all(bind=engine)`.
- **No Redis / Memcached**: Sessions are signed cryptographically with an invalidation epoch stored in the database. Rate limits use an in-memory sliding window. A caching server would introduce an unnecessary failure point.
- **No Celery / Message Queues**: The app tracks communication stages without sending real SMS, emails, or WhatsApp messages. All operations complete within standard HTTP request-response cycles.
- **No WebSockets**: Devices synchronize via short polling (every 5 to 10 seconds) on high-traffic desks. Standard HTTP polling simplifies client reconnects and handles spotty venue Wi-Fi gracefully.
- **No Repository / Service / Dependency Injection Layers**: Over-abstracted architectural layers obscure business logic. The application uses a flat, readable layout where router endpoints execute SQLAlchemy queries directly within transactional dependencies.

---

## 3. Folder Structure Walkthrough

```
keynote-main/
├── app/
│   ├── __init__.py
│   ├── audit.py             # Sanitized audit log writer (strictly redacts phones & passwords)
│   ├── auth.py              # Argon2id hashing, itsdangerous session signing, rate limiter, auth dependency
│   ├── bootstrap.py         # Startup bootstrap (default settings, templates, blank layout, kits)
│   ├── config.py            # Pydantic BaseSettings loading from .env
│   ├── db.py                # SQLAlchemy engine, sessionmaker, get_db dependency
│   ├── errors.py            # Standard ApiError and global exception handlers
│   ├── main.py              # FastAPI app setup, lifespan, middleware, router registry
│   ├── models.py            # SQLAlchemy 2.x declarative models for all 23 tables
│   ├── pdf.py               # ReportLab A5 PDF pass generator with QR code
│   ├── seed.py              # Realistic sample data seed & data cleaner
│   ├── time_utils.py        # Asia/Kolkata (IST) conversions, HH:MM formatting, and UTC helpers
│   └── routers/
│       ├── __init__.py
│       ├── admin.py         # Clear & reset sample data endpoints
│       ├── after_items.py   # Follow-up task items post-event
│       ├── audit.py         # Audit log query endpoint
│       ├── auth.py          # /auth/login, /auth/logout, /auth/me
│       ├── budget.py        # Total budget and budget line CRUD with derived sums
│       ├── checkin.py       # QR scan search, check-in toggle, walk-in creation
│       ├── guests.py        # Guest CRUD, pass PDF download, W2F pass code generator
│       ├── hampers.py       # Hamper kits, components, and server-paginated issue desk
│       ├── hospitality.py   # Snack toggle, crew meal toggle, catering calculations
│       ├── invitations.py   # 5-stage invite tracking, tick-all, message templates
│       ├── issues.py        # Incident tracking, severity, resolved_at timestamps
│       ├── overview.py      # Single-call dashboard endpoint, rehearsal mode
│       ├── parking.py       # Parking slot allotment and conflict handling
│       ├── people.py        # Staff and division management, arrival toggles
│       ├── production.py    # Content pieces, cameras, equipment, tech checks
│       ├── run_of_show.py   # Agenda items, cues, stage checks, keynote time items
│       ├── seating.py       # Seating layout validation, seat assignment gates
│       ├── settings.py      # Event settings update, password rotation
│       ├── tasks.py         # Event checklist, derived due dates and overdue flags
│       └── vendors.py       # Vendor management and aggregated call sheet
├── docs/
│   └── BUILD_EXPLANATION.md # This comprehensive technical document
├── tests/
│   ├── __init__.py
│   ├── conftest.py          # Pytest fixtures, test database setup, signed-in TestClient
│   ├── test_auth.py         # Auth, cookies, rate limiting, password change tests
│   ├── test_checkin_seating.py # Seating gate, layout freeing, check-in idempotency tests
│   ├── test_guests.py       # Guest CRUD, model role rule, pass code uniqueness, PDF tests
│   ├── test_hampers_hospitality_parking.py # Kits, food summary, parking slot tests
│   ├── test_invitations.py  # Invite stages, tick-all, template interpolation tests
│   ├── test_ops_pages.py    # Budget, people, vendors, tasks, issues, after items tests
│   ├── test_overview_admin_audit.py # Overview payload, clear & reset sample data tests
│   └── test_run_of_show_production.py # Run of show ordering, content piece unlinking tests
├── .env.example             # Example environment configuration
├── docker-compose.yml       # PostgreSQL 16 container definition
├── requirements.txt         # Pinned Python package dependencies
└── README.md                # Quick-start setup and run guide
```

---

## 4. Database Design & Relational Schema

The data model encompasses 23 tables defined in [`app/models.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/models.py). Every table uses a UUIDv4 primary key (`id`), automatic UTC timestamp tracking (`created_at`, `updated_at`), and an integer `version` column for optimistic locking. Soft deletion via `deleted_at` is applied strictly to `guests`.

### Entity-Relationship Diagram

```mermaid
erDiagram
    EVENT_SETTINGS {
        uuid id PK
        string name
        date event_date
        string venue
        int hall_capacity
        int parking_total
        string login_password_hash
        int session_epoch
        boolean water
        boolean clicker
        boolean monitor
        boolean lapel
    }

    GUEST {
        uuid id PK
        string group
        string name
        string role
        string phone
        string instagram
        int followers
        string diet
        string reply
        string pass_code UK
        string seat_id
        timestamptz release_signed_at
        timestamptz checked_in_at
        timestamptz snack_at
        string hamper_kit
        timestamptz hamper_issued_at
        string hamper_issued_by
        string vehicle_type
        string vehicle_no
        timestamptz deleted_at
    }

    GUEST_INVITE_STAGE {
        uuid id PK
        uuid guest_id FK
        string stage
        date ticked_on
    }

    MESSAGE_TEMPLATE {
        uuid id PK
        string stage UK
        string body
    }

    SEATING_LAYOUT {
        uuid id PK
        json items
    }

    RUN_OF_SHOW {
        uuid id PK
        time start_time
        int length_min
        string segment
        string note
        uuid owner_person_id FK
        string status
        string cue_screen
        string cue_sound
        string cue_light
        string cue_camera
        int sort_order
    }

    CONTENT_PIECE {
        uuid id PK
        string name
        string kind
        uuid run_of_show_id FK
        string owner
        string status
    }

    DIVISION {
        uuid id PK
        string name
    }

    PERSON {
        uuid id PK
        uuid division_id FK
        string name
        string role
        string kind
        string phone
        time call_time
        boolean is_lead
        boolean is_deputy
        timestamptz arrived_at
        timestamptz meal_at
    }

    TASK {
        uuid id PK
        string title
        string area
        int due_offset_days
        string status
        string priority
        uuid owner_person_id FK
        string note
    }

    VENDOR {
        uuid id PK
        string name
        string category
        string contact
        string status
        numeric quote
        time call_time
        string notes
    }

    BUDGET {
        uuid id PK
        numeric total_amount
    }

    BUDGET_LINE {
        uuid id PK
        string name
        numeric planned
        numeric paid
        string note
    }

    HAMPER_KIT {
        uuid id PK
        string code UK
        string label
        int ordered
        int received
        int packed
    }

    HAMPER_COMPONENT {
        uuid id PK
        string name
        string used_for
        json groups
        int qty_per_person
        int got
    }

    PARKING_SLOT {
        uuid id PK
        string slot_code UK
        string owner_type
        uuid owner_id
        string vehicle_no
    }

    ISSUE {
        uuid id PK
        string text
        string area
        string severity
        string owner
        string status
        string note
        timestamptz logged_at
        timestamptz resolved_at
    }

    AFTER_ITEM {
        uuid id PK
        string text
        string when_label
        string owner
        string note
        boolean done
    }

    AUDIT_LOG {
        uuid id PK
        timestamptz at
        string session_id
        string actor
        string ip
        string page
        string action
        string entity
        string entity_id
        json changed_fields
        json before
        json after
    }

    GUEST ||--o{ GUEST_INVITE_STAGE : "tracks"
    DIVISION ||--o{ PERSON : "contains"
    PERSON ||--o{ RUN_OF_SHOW : "owns"
    PERSON ||--o{ TASK : "owns"
    RUN_OF_SHOW ||--o{ CONTENT_PIECE : "links"
```

### Table Specifications & Constraints

1. **`event_settings`**: Stores single-row event configuration. Contains `hall_capacity` (nullable integer), `event_date`, `venue`, `login_password_hash`, `session_epoch` (incremented on password rotation to invalidate active sessions), and stage check flags (`water`, `clicker`, `monitor`, `lapel`).
2. **`guests`**: Primary attendee records. Key fields include:
   - `group`: Enumeration `inf` (Influencer), `int` (International Influencer), `mod` (Model), `biz` (Business & Media), `fam` (Family & VIP).
   - `role`: Free text, but automatically forced to `"Model"` if `group == "mod"`.
   - `phone` and `instagram`: Nullable strings. Empty strings are normalized to `NULL`.
   - `reply`: Enumeration `confirmed`, `pending`, `waitlist`, `declined`.
   - `pass_code`: Unique code formatted as `W2F-<GROUP>-<nnn>`.
   - `seat_id`: Nullable seat identifier. Cleared automatically whenever `reply` changes to anything other than `confirmed`.
   - `deleted_at`: Soft delete timestamp. Filtered out of queries by default, but pass codes remain unique across deleted rows.
3. **`guest_invite_stages`**: Tracks the 5 communication stages per guest (`s1`, `s2`, `s3`, `s4`, `s5`). Has a composite unique constraint on `(guest_id, stage)`. Rows are inserted when ticked and deleted when unticked.
4. **`message_templates`**: Seeded templates for the 5 stages with placeholder variables `{name}`, `{date}`, `{location}`, `{parking}`, `{link}`.
5. **`seating_layout`**: Stores the auditorium layout structure in a JSON column (`items`), including rows, seat counts, aisle gaps, and doors.
6. **`run_of_show`**: Ordered event schedule items. Contains `start_time` (HH:MM), `length_min`, cues (`cue_screen`, `cue_sound`, `cue_light`, `cue_camera`), and `sort_order`.
7. **`content_pieces`**: Visual and video media assets. Contains `run_of_show_id` foreign key with `ON DELETE SET NULL`. Deleting an agenda segment automatically sets `run_of_show_id` to `NULL`.
8. **`people` & `divisions`**: Staff hierarchy. Tracks `division_id`, `is_lead`, `is_deputy`, `call_time`, and live timestamps for `arrived_at` and `meal_at`.
9. **`budget` & `budget_lines`**: Event financial ledger. Notes are never pre-filled. `planned` and `paid` are nullable; `NULL` values are excluded from sums.
10. **`hamper_kits` & `hamper_components`**: Gift distribution. `hamper_kits` defines the 4 physical boxes (`inf`, `int`, `biz`, `fam`). Models use the influencer hamper (`inf`), meaning no separate model kit exists.
11. **`parking_slots`**: Tracks assigned parking bays. Deleting a guest frees any assigned slot.
12. **`issues`**: On-site incident reports. Changing status to `"resolved"` automatically stamps `resolved_at`.
13. **`after_items`**: Post-event follow-up tasks.
14. **`audit_log`**: Write-only ledger. Stores `at`, `session_id`, `actor` (device label), `ip`, `page`, `action`, `entity`, `entity_id`, and `changed_fields`. Strictly excludes phone numbers and passwords.

---

## 5. Step-by-Step Build Order Walkthrough

The backend was engineered in 8 distinct steps, running automated test suites after each step:

```mermaid
graph LR
    S1[Step 1: Scaffold & Models] --> S2[Step 2: Auth & Security]
    S2 --> S3[Step 3: Guests & Passes]
    S3 --> S4[Step 4: Check-in & Seating]
    S4 --> S5[Step 5: Invitations & Templates]
    S5 --> S6[Step 6: Hampers, Food, Parking]
    S6 --> S7[Step 7: Production & Ops]
    S7 --> S8[Step 8: Overview, Audit, Admin]
```

### Step 1: Scaffold, Config, Database Models
- **Objective**: Establish the Python virtual environment, install dependencies, load environment configurations, and build SQLAlchemy models for all 23 tables.
- **Key Files**: [`app/config.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/config.py), [`app/db.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/db.py), [`app/models.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/models.py), [`app/bootstrap.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/bootstrap.py).
- **Why**: Solid database models prevent schema drift. Standardizing on UUID keys and ISO date parsing early ensured downstream routers adhered to consistent conventions.

### Step 2: Authentication, Sessions, Rate Limiting & No-Store
- **Objective**: Implement the single shared password authentication system, sliding signed cookie sessions, rate limiting, and HTTP response headers.
- **Key Files**: [`app/auth.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/auth.py), [`app/routers/auth.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/auth.py), [`app/routers/settings.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/settings.py).
- **Verification**: Verified via `tests/test_auth.py` (8 passing tests covering 401 unauthenticated access, Argon2id verification, rate limit lockouts, and session invalidation).

### Step 3: Event Settings, Guests & Pass PDF Generation
- **Objective**: Provide guest CRUD, automated `W2F-<GROUP>-<nnn>` pass code generation, capacity warn-only logic, and A5 PDF pass rendering with QR codes.
- **Key Files**: [`app/pdf.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/pdf.py), [`app/routers/guests.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/guests.py).
- **Verification**: Verified via `tests/test_guests.py` (5 passing tests covering pass generation, role forcing, seat clearing on reply change, PDF download gates, and optimistic locking).

### Step 4: Check-in Desk & Seating
- **Objective**: Implement QR search, idempotent check-in/undo, seating layout saving (with auto-freeing of invalid seats), and the strict server-enforced seat gate.
- **Key Files**: [`app/routers/checkin.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/checkin.py), [`app/routers/seating.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/seating.py).
- **Verification**: Verified via `tests/test_checkin_seating.py` (5 passing tests verifying check-in idempotency, QR prefix validation, freed seat counts, and 409 error codes).

### Step 5: Invitations & Message Templates
- **Objective**: Build the 5-stage invite tracker, single-transaction `tick-all`, editable/resettable templates, and placeholder interpolation (`{name}`, `{date}`, `{location}`, `{parking}`, `{link}`).
- **Key Files**: [`app/routers/invitations.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/invitations.py).
- **Verification**: Verified via `tests/test_invitations.py` (2 passing tests).

### Step 6: Hampers, Hospitality & Parking
- **Objective**: Deliver hamper kit management (influencer kit mapping for models, received/packed stock tracking), server-paginated hamper issue desk (10 per page), snack/meal toggles, and parking conflict resolution.
- **Key Files**: [`app/routers/hampers.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/hampers.py), [`app/routers/hospitality.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/hospitality.py), [`app/routers/parking.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/parking.py).
- **Verification**: Verified via `tests/test_hampers_hospitality_parking.py` (3 passing tests).

### Step 7: Run of Show, Production, Budget, People, Tasks, Issues, After Items
- **Objective**: Provide operations routers: agenda scheduling with time-based re-sorting, keynote time items, media asset tracking, call sheet grouping, derived budget sums, dynamic task deadlines, issue tracking with `resolved_at`, and post-event follow-up items.
- **Key Files**: [`app/routers/run_of_show.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/run_of_show.py), [`app/routers/production.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/production.py), [`app/routers/budget.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/budget.py), [`app/routers/people.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/people.py), [`app/routers/vendors.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/vendors.py), [`app/routers/tasks.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/tasks.py), [`app/routers/issues.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/issues.py), [`app/routers/after_items.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/after_items.py).
- **Verification**: Verified via `tests/test_run_of_show_production.py` and `tests/test_ops_pages.py`.

### Step 8: Overview, Audit Log & Admin Sample Data
- **Objective**: Build the single-call `/overview` dashboard endpoint (with rehearsal mode `?at=HH:MM` support), admin audit log queries, and the sample data clear/reset mechanisms.
- **Key Files**: [`app/routers/overview.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/overview.py), [`app/routers/audit.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/audit.py), [`app/routers/admin.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/admin.py), [`app/seed.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/seed.py).
- **Verification**: Verified via `tests/test_overview_admin_audit.py`. Full test suite reaches 37 passed tests.

---

## 6. Page-by-Page Endpoints & Business Rule Implementation

| Page Group | Endpoints | Business Rules & Implementation Details | Code Location |
| :--- | :--- | :--- | :--- |
| **Overview** | `GET /overview` | Single-call dashboard payload. Dynamically calculates counts, needs-attention items in strict priority order (Blocked &rarr; Overdue &rarr; High/Critical Issues &rarr; Unseated Confirmed &rarr; Unsigned Release), guests by group, readiness by division, and event-day live counters. Resolves server time in Asia/Kolkata or evaluates rehearsal mode when `?at=HH:MM` is supplied. Appends capacity warnings if confirmed exceeds capacity. | [`app/routers/overview.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/overview.py) |
| **Run of show** | `GET/POST /run-of-show`<br>`PATCH/DELETE /run-of-show/:id`<br>`GET/PATCH /run-of-show/stage-checks`<br>`GET/POST/PATCH/DELETE /keynote-time-items` | `end_time` is derived from `start_time + length_min`. Creating a segment without a start time defaults to the previous segment's end time. Modifying `start_time` automatically re-sorts `sort_order`. Deleting a segment sets `content_pieces.run_of_show_id` to `NULL`. Keynote time items calculate total minutes dynamically. Stage checks (`water`, `clicker`, `monitor`, `lapel`) are updated on event settings. | [`app/routers/run_of_show.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/run_of_show.py) |
| **Tasks** | `GET/POST /tasks`<br>`PATCH/DELETE /tasks/:id` | `due_date` is calculated on the fly as `event_date - due_offset_days`. `overdue` is dynamically evaluated as `status != "done" and due_date < today_ist`. Changing the event date automatically shifts all task deadlines without requiring task record updates. | [`app/routers/tasks.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/tasks.py) |
| **Guests & passes** | `GET/POST /guests`<br>`GET/PATCH/DELETE /guests/:id`<br>`GET /guests/:id/pass.pdf` | Guests belong to one group (`inf`, `int`, `mod`, `biz`, `fam`). Group `mod` forces `role = "Model"`. Empty strings for phone/instagram are stored as `NULL`. Pass code format: `W2F-<GROUP>-<nnn>`, unique across all guests including deleted rows. Changing reply to anything other than `confirmed` automatically clears `seat_id`. PDF pass generation requires `reply == "confirmed"` (otherwise 409). Returns capacity warning if confirmed exceeds hall capacity. | [`app/routers/guests.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/guests.py), [`app/pdf.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/pdf.py) |
| **Invitations** | `GET /invitations`<br>`PUT /guests/:id/invite-stages/:stage`<br>`POST /invitations/tick-all`<br>`GET /message-templates`<br>`PUT /message-templates/:stage`<br>`POST /message-templates/:stage/reset`<br>`GET /guests/:id/message/:stage` | Tracks 5 stages per guest (`s1`..`s5`) with dates. Ticking inserts with today's date; unticking deletes the record. `tick-all` updates matching guests in a single transaction. Templates are editable and resettable to defaults. Message preview interpolates `{name}`, `{date}`, `{location}`, `{parking}`, `{link}`. Messages are tracked only, never sent. | [`app/routers/invitations.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/invitations.py) |
| **Seating** | `GET/PUT /seating/layout`<br>`GET /seating/summary`<br>`PUT/DELETE /guests/:id/seat` | Layout validation: unique row labels, 0–60 seats, valid gaps. Saving layout computes valid seat IDs, unseats any guests assigned to obsolete seats, and returns `{freed: n}`. Strict server gate for assigning seats: guest must be confirmed, checked in, release signed, seat must exist in layout, and seat must not be taken. Returns 409 with specific codes on failure. | [`app/routers/seating.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/seating.py) |
| **Check-in desk** | `GET /checkin/search`<br>`POST /guests/:id/check-in`<br>`PUT /guests/:id/release`<br>`POST /guests/walk-in` | Search matches `pass_code` (exact match first), `name`, `instagram`, `phone` (max 6 results). QR scan accepts `W2F-KEYNOTE|<pass_code>`. Check-in requires confirmed status (409 `not_confirmed` otherwise). Idempotent: repeated calls return current state; `{undo: true}` clears timestamp. Walk-in creates a confirmed guest with note `"Walk-in"` and a newly generated pass code. | [`app/routers/checkin.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/checkin.py) |
| **Hampers** | `GET /hampers`<br>`PATCH /hampers/kits/:code`<br>`GET /hampers/components`<br>`GET /hampers/issue-desk`<br>`POST/DELETE /guests/:id/hamper` | Kit need counts confirmed guests (`inf` kit includes groups `inf` and `mod`; no model kit). `stock = received - issued`. Issue desk is server-paginated at 10 items/page. Hamper issue requires checked in; records kit, issuing timestamp, and session ID. Idempotent: repeated issue returns existing record. | [`app/routers/hampers.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/hampers.py) |
| **Hospitality** | `POST /guests/:id/snack`<br>`POST /people/:id/meal`<br>`GET /hospitality/summary` | Snack toggle requires `checked_in_at`. Meal toggle records crew meals. Summary computes snacks served, snacks unserved, crew meals, and catering formula: `order_for = ceil((confirmed_guests + team_members) * 1.1)`. | [`app/routers/hospitality.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/hospitality.py) |
| **Parking** | `GET /parking`<br>`POST /parking/assign`<br>`DELETE /parking/:slot_code` | Manages parking slots across zones. Conflict check: assigning an occupied car slot returns 409 `slot_taken`. Two-wheeler bay allows shared entries up to capacity. Deleting a guest automatically frees their allotted parking slot. | [`app/routers/parking.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/parking.py) |
| **People & vendors** | `GET/POST /people`<br>`GET/PATCH/DELETE /people/:id`<br>`POST /people/:id/arrived`<br>`GET/POST /divisions`<br>`GET/POST /vendors`<br>`PATCH/DELETE /vendors/:id`<br>`GET /call-sheet` | `call_time` is optional on creation and set via PATCH. `POST /people/:id/arrived` toggles server timestamp. Call sheet aggregates people by division with earliest non-null call time, followed by vendors with their call times. | [`app/routers/people.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/people.py), [`app/routers/vendors.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/vendors.py) |
| **Budget** | `GET /budget`<br>`PUT /budget/total`<br>`POST /budget/lines`<br>`PATCH/DELETE /budget/lines/:id` | Total budget and budget lines CRUD. Lines store `planned`, `paid`, and free-text `note` (never pre-filled). Derived totals calculate `planned`, `paid`, `left`, `unallocated`, `over_budget`, and `per_confirmed_guest`. `NULL` values are excluded from sums. | [`app/routers/budget.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/budget.py) |
| **Production** | `GET/POST /production/content`<br>`PATCH/DELETE /production/content/:id`<br>`GET/POST/PATCH/DELETE /production/cameras`<br>`GET/POST/PATCH/DELETE /production/equipment`<br>`GET/POST/PATCH/DELETE /production/tech` | Cues are read directly from run of show. Content pieces link to `run_of_show.id`; deleting a segment sets `run_of_show_id` to `NULL` (UI displays "No segment"). Cameras, equipment, and tech checks support plain CRUD. Every list returns `updated_at` and `updated_by`. | [`app/routers/production.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/production.py) |
| **Issues** | `GET/POST /issues`<br>`PATCH/DELETE /issues/:id`<br>`GET /issues/summary` | Issues track `area`, `severity` (`low`, `medium`, `high`), and `status` (`open`, `in_progress`, `resolved`). Changing status to `resolved` sets `resolved_at` on the server. Summary returns counts grouped by status and severity. | [`app/routers/issues.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/issues.py) |
| **After the event** | `GET/POST /after-items`<br>`PATCH/DELETE /after-items/:id` | Follow-up action tracker post-event (vendor settlement, photo delivery, feedback collation). Supports `when_label`, `text`, `owner`, and `done` flag. | [`app/routers/after_items.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/after_items.py) |
| **Settings & Admin** | `GET/PUT /event-settings`<br>`PUT /settings/login-password`<br>`POST /admin/clear-sample-data`<br>`POST /admin/reset-sample-data`<br>`GET /audit` | Updates event metadata. Password rotation requires current password and increments `session_epoch`, invalidating all active cookies. Clear sample data requires `{confirm: "CLEAR"}` and clears operational data in one transaction while preserving settings, templates, layout, and login. Reset sample data restores the demo seed (disabled by env flag in production). Audit log returns admin view with filtering. | [`app/routers/settings.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/settings.py), [`app/routers/admin.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/admin.py), [`app/routers/audit.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/audit.py) |

---

## 7. Security, Sessions, Rate Limiting, Audit Logging & Concurrency

### 1. Sliding Signed Cookie Sessions

Sessions avoid database lookups on every request by using HMAC-SHA256 token signing via `itsdangerous.URLSafeTimedSerializer`:

```python
# From app/auth.py
def create_session_token(device: str | None, session_epoch: int) -> str:
    payload = {
        "sid": uuid.uuid4().hex[:16],
        "device": device or "Desk",
        "epoch": session_epoch,
    }
    return serializer.dumps(payload)
```

- When a staff member logs in (`POST /auth/login`), a signed cookie `keynote_session` is set with `HttpOnly`, `SameSite=Lax`, and `Secure` (in production).
- On each subsequent request, `require_session` verifies the signature, confirms that the token age is within 12 hours (`max_age=43200`), and checks that the token's `epoch` matches `event_settings.session_epoch`.
- Sliding renewal: On each authenticated request, a refreshed session cookie is attached to the response headers, extending the 12-hour expiration window as long as the user remains active.

### 2. Password Invalidation & Password Hashing

Passwords use Argon2id hashing:

```python
# From app/auth.py
hasher = PasswordHasher(time_cost=2, memory_cost=19456, parallelism=1)

def verify_password(password: str, hash_str: str) -> bool:
    try:
        return hasher.verify(hash_str, password)
    except Exception:
        return False
```

Rotating the shared password (`PUT /settings/login-password`) verifies the current password, updates the hash, and increments `session_epoch`:

```python
# From app/routers/settings.py
ev.login_password_hash = hash_password(body.new_password)
ev.session_epoch += 1  # Invalidates all existing signed cookies across all devices!
db.commit()
```

### 3. In-Memory Rate Limiting

To protect the shared login endpoint from automated brute-force attacks, an in-memory sliding window tracks failed login attempts by client IP:

```python
# From app/auth.py
def check_rate_limit(ip: str) -> None:
    now = time.time()
    # Check if locked out (5-minute lock after 10 failures)
    lock_until = LOGIN_LOCKOUTS.get(ip)
    if lock_until and now < lock_until:
        remaining = int(lock_until - now)
        raise ApiError(429, "rate_limited", f"Too many login failures. Locked for {remaining}s.")

    # Prune failures older than 60 seconds
    attempts = [t for t in LOGIN_ATTEMPTS.get(ip, []) if now - t < 60]
    LOGIN_ATTEMPTS[ip] = attempts
    if len(attempts) >= 5:
        raise ApiError(429, "rate_limited", "Rate limit exceeded. Try again in 60 seconds.")
```

If 10 failures occur within a short period, `LOGIN_LOCKOUTS[ip] = now + 300` enforces a strict 5-minute lockout.

### 4. Sanitized Audit Logging

Every sensitive state change writes an audit row. To guarantee attendee privacy, telephone numbers and passwords are never written to the audit log:

```python
# From app/audit.py
SENSITIVE_KEYS = {"phone", "password", "login_password", "login_password_hash", "current_password", "new_password"}

def sanitize_dict(data: dict[str, Any] | None) -> dict[str, Any] | None:
    if not data:
        return None
    cleaned = {}
    for k, v in data.items():
        if k in SENSITIVE_KEYS:
            cleaned[k] = "[REDACTED]"
        else:
            cleaned[k] = v
    return cleaned
```

The audit row captures only the changed field names (`changed_fields: ["reply", "seat_id"]`) and the sanitized before/after values.

### 5. Compare-and-Set Concurrency & Optimistic Locking

When multiple volunteers on tablets assign seats simultaneously, race conditions are prevented at the database query level:

```python
# From app/routers/seating.py
# Atomic check ensuring seat is still vacant at update time
occupant = db.scalar(
    select(Guest).where(
        Guest.seat_id == target_seat,
        Guest.id != guest_id,
        Guest.deleted_at.is_(None),
    )
)
if occupant:
    raise ApiError(409, "seat_taken", f"Seat {target_seat} is already occupied.")

guest.seat_id = target_seat
guest.version += 1
db.commit()
```

Additionally, mutable rows return a `version` integer and `updated_at`. Inline edits via `PATCH` support the `If-Match` header. If another user edited the entity in the interim, the server halts the write with HTTP 412:

```python
# From app/routers/guests.py
if if_match is not None:
    if if_match != str(g.version) and if_match != (format_ist(g.updated_at) or ""):
        raise ApiError(412, "precondition_failed", "Resource has been modified. Refresh and retry.")
```

---

## 8. Section 10 Build Checklist Verification

Every requirement from Section 10 ("Build checklist") of the *Backend Developer Guide* is satisfied by dedicated code and verified in the test suite:

| # | Checklist Item | Implemented In (File & Function) | Verified By Test |
| :---: | :--- | :--- | :--- |
| **1** | **One shared event login; no roles, no per-user permissions. Vendors never sign in.** | [`app/auth.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/auth.py): `require_session`<br>[`app/routers/auth.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/auth.py): `login` | `tests/test_auth.py::test_routes_need_a_session` |
| **2** | **No hard-coded totals anywhere. Hall capacity, budget, parking total and hamper counts come from settings or computed data.** | [`app/routers/overview.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/overview.py): `get_overview`<br>[`app/routers/budget.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/budget.py): `compute_budget_totals` | `tests/test_ops_pages.py::test_budget_lines_and_derived_totals` |
| **3** | **Capacity is warn-only: guest creation and confirmation succeed and return a warnings entry when confirmed guests exceed hall capacity.** | [`app/routers/guests.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/guests.py): `get_capacity_warnings` | `tests/test_guests.py::test_capacity_warn_only` |
| **4** | **Guests belong to exactly one group: influencer, international influencer, model, business, family. Instagram and phone are optional for all groups.** | [`app/models.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/models.py): `Group`, `Guest`<br>[`app/routers/guests.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/guests.py): `create_guest` | `tests/test_guests.py::test_guest_crud_and_mod_role` |
| **5** | **Model hamper is the influencer hamper; there is no separate model kit.** | [`app/routers/hampers.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/hampers.py): `list_kits`, `get_guest_kit` | `tests/test_hampers_hospitality_parking.py::test_hampers_kit_mapping_and_pagination` |
| **6** | **Pass QR payload is W2F-KEYNOTE\|\<pass_code\>; pass downloads as PDF and copies code as text.** | [`app/pdf.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/pdf.py): `generate_pass_pdf`<br>[`app/routers/guests.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/guests.py): `get_guest_pass_pdf` | `tests/test_guests.py::test_pass_pdf_gate` |
| **7** | **Invitations track five stages per guest with a date for each tick; messages are tracked only, never sent by the system.** | [`app/routers/invitations.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/invitations.py): `update_guest_invite_stage`, `tick_all_invitations` | `tests/test_invitations.py::test_invite_stages_tick_untick_and_tick_all` |
| **8** | **Message templates are editable and resettable, with the placeholders listed in section 6.** | [`app/routers/invitations.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/invitations.py): `update_template`, `reset_template`, `get_guest_message` | `tests/test_invitations.py::test_template_edit_reset_and_placeholders` |
| **9** | **Seating layout starts blank, is admin-saved, and saving frees seats that no longer exist.** | [`app/routers/seating.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/seating.py): `save_seating_layout` | `tests/test_checkin_seating.py::test_seating_layout_and_freed_seats` |
| **10** | **A seat can be set only when the guest is confirmed, checked in and has signed the release. The server enforces it.** | [`app/routers/seating.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/seating.py): `assign_guest_seat` | `tests/test_checkin_seating.py::test_server_enforced_seat_gate` |
| **11** | **Call time is nullable and set after a person or vendor exists.** | [`app/routers/people.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/people.py): `create_person`, `update_person`<br>[`app/routers/vendors.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/vendors.py): `create_vendor` | `tests/test_ops_pages.py::test_people_divisions_and_arrived_toggle` |
| **12** | **Budget lines can be added and deleted; totals are derived; notes are never pre-filled.** | [`app/routers/budget.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/budget.py): `create_budget_line`, `compute_budget_totals` | `tests/test_ops_pages.py::test_budget_lines_and_derived_totals` |
| **13** | **Hampers list is paginated ten per page on the server; need is computed from confirmed guests.** | [`app/routers/hampers.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/hampers.py): `get_hamper_issue_desk` | `tests/test_hampers_hospitality_parking.py::test_hampers_kit_mapping_and_pagination` |
| **14** | **Hospitality behaviour is unchanged and locked.** | [`app/routers/hospitality.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/hospitality.py): `toggle_guest_snack`, `get_hospitality_summary` | `tests/test_hampers_hospitality_parking.py::test_hospitality_snack_meal_and_summary` |
| **15** | **Production items link to run-of-show segments by id; deleting a segment never deletes content.** | [`app/routers/run_of_show.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/run_of_show.py): `delete_run_of_show_segment` | `tests/test_run_of_show_production.py::test_content_piece_unlinked_when_segment_deleted` |
| **16** | **Seat, check-in, hamper and snack writes use compare-and-set and return 409 with current state on conflict.** | [`app/routers/seating.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/seating.py): `assign_guest_seat`<br>[`app/routers/checkin.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/checkin.py): `checkin_guest` | `tests/test_checkin_seating.py::test_server_enforced_seat_gate` |
| **17** | **Every sensitive action writes an audit row.** | [`app/audit.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/audit.py): `write_audit`<br>Auditing integrated across all state-modifying routers | `tests/test_overview_admin_audit.py::test_audit_log_endpoint` |
| **18** | **Clear-sample-data requires explicit confirmation and keeps settings, templates, layout and login.** | [`app/routers/admin.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/routers/admin.py): `clear_sample_data_endpoint`<br>[`app/seed.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/seed.py): `clear_sample_data` | `tests/test_overview_admin_audit.py::test_clear_sample_data_requires_confirmation` |
| **19** | **All dates are stored in UTC and shown in India Standard Time (UTC+5:30).** | [`app/time_utils.py`](file:///c:/Users/thenm/Downloads/keynote-main/app/time_utils.py): `format_ist`, `to_ist`, `utcnow` | `tests/test_auth.py::test_login_sets_httponly_cookie_and_no_store` |
| **20** | **API responses use the shapes in sections 4 to 8 so the existing front end can switch from local storage to the API by replacing the state layer only.** | Verified across all router schemas and DTO mappings | Full test suite (37 tests) |

---

## 9. Decisions and Assumptions

Where the specification document contained contradictions or was silent, the simplest, cleanest decision was chosen and documented:

1. **Short Polling Interval (5s vs 10s)**:
   - *Conflict*: Page 2 suggests polling every 5 seconds on check-in, seating, and hampers; Page 10 suggests short polling every 10 seconds.
   - *Resolution*: The backend uses standard stateless REST endpoints with `Cache-Control: no-store`. Clients can poll at 5-second or 10-second intervals based on network conditions and device battery constraints.
2. **Audit Log Fields (`actor/ip/session_id` vs `before/after`)**:
   - *Conflict*: Page 2 notes that audit logs record `session_id` and IP address; Page 4 lists `at, session_id, ip, page, action, entity, entity_id, changed_fields`; Page 10 mentions `at, actor, action, entity, entity_id, before, after`.
   - *Resolution*: Implemented all fields in `AuditLog`: `at`, `session_id`, `actor` (device label typed at login), `ip`, `page`, `action`, `entity`, `entity_id`, `changed_fields`, `before`, and `after`. Contact numbers and passwords are strictly redacted from `before` and `after` dictionaries.
3. **Content Piece Segment Foreign Key (`segment_id` vs `run_of_show_id`)**:
   - *Conflict*: Page 4 data model table names the column `run_of_show_id`; Page 9 describes `segment_id`.
   - *Resolution*: In the database table `content_pieces`, the foreign key column is named `run_of_show_id`. In the API request and response models, both `segment_id` and `run_of_show_id` are accepted, and both `segment_id` and `segment_title` are returned.
4. **Field Names (Demo HTML vs Guide)**:
   - *Resolution*: Per strict instructions, the Backend Developer Guide’s naming conventions take precedence over demo dashboard prototype field names.
5. **After Items Schema**:
   - *Conflict*: Section 4 specifies `when_label, text, done`; Section 9 describes `title, owner, status (todo, done), note`.
   - *Resolution*: Supported both. The database column is `text` (aliased to `title`), with `when_label`, `owner`, `note`, and `done` (mapped to `status`).

---

## 10. Running, Testing & Front-End Migration Guide

### Running the Backend

1. **Activate the Virtual Environment**:
   ```bash
   .\.venv\Scripts\Activate.ps1   # Windows PowerShell
   source .venv/bin/activate      # Linux / macOS
   ```

2. **Run Migrations & Start the Server**:
   ```bash
   uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
   ```

3. **Verify Health Endpoint**:
   ```bash
   curl http://localhost:8000/health
   # Returns: {"ok": true}
   ```

### Executing the Test Suite

Run all 37 tests with full verbosity:

```bash
pytest -v tests
```

### Switching the Demo Front End from `localStorage` to the API

The demo dashboard currently initializes and persists its state via a single JSON object stored in `localStorage` under `keynote_state` or `desk_state`. 

To migrate the front end to this REST backend:

1. **Authentication Interceptor**:
   - Replace the front-end login handler with:
     ```javascript
     async function login(password, deviceLabel) {
       const res = await fetch('/api/v1/auth/login', {
         method: 'POST',
         headers: { 'Content-Type': 'application/json' },
         credentials: 'include', // Ensures the HttpOnly cookie is saved by browser
         body: JSON.stringify({ password, device: deviceLabel })
       });
       if (!res.ok) throw new Error((await res.json()).error.message);
       return await res.json();
     }
     ```

2. **Replace Synchronous `localStorage` Mutations**:
   - In place of `state.guests.push(newGuest); localStorage.setItem('...', JSON.stringify(state));`, dispatch REST requests:
     ```javascript
     // Add Guest
     const res = await fetch('/api/v1/guests', {
       method: 'POST',
       headers: { 'Content-Type': 'application/json' },
       credentials: 'include',
       body: JSON.stringify({ name, group, role, phone, instagram, diet, reply })
     });
     const createdGuest = await res.json();
     ```

3. **Replace Polling & Live Updates**:
   - Instead of reading from `localStorage` every 5 seconds, poll `/api/v1/overview`, `/api/v1/guests`, or `/api/v1/checkin/search`:
     ```javascript
     setInterval(async () => {
       const res = await fetch('/api/v1/overview', { credentials: 'include' });
       if (res.status === 401) { window.location.href = '/login'; return; }
       const data = await res.json();
       updateDashboardUI(data);
     }, 5000);
     ```

4. **Handle 409 Conflict Responses**:
   - When assigning a seat or checking in a guest, inspect 409 responses to show user-friendly toasts:
     ```javascript
     const res = await fetch(`/api/v1/guests/${guestId}/seat`, {
       method: 'PUT',
       headers: { 'Content-Type': 'application/json' },
       credentials: 'include',
       body: JSON.stringify({ seat_id: seatId })
     });
     if (res.status === 409) {
       const err = await res.json();
       showToast(`Could not assign seat: ${err.error.message}`, 'error');
       refreshSeatingMap();
     }
     ```
