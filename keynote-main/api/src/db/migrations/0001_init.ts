// Migration 1: every table from guide B2.
// Conventions: ids are UUID text, event_id points to the event, times are UTC DATETIME(6),
// row_version goes up on every change, money is whole rupees in BIGINT, and guests, hampers
// and check-ins are never deleted (deleted_at / voided_at keep the history).
import { sql, type Kysely } from 'kysely';

const STD = `
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  row_version INT NOT NULL DEFAULT 1`;

const TABLES = [
  `CREATE TABLE events (
    id CHAR(36) PRIMARY KEY,
    name VARCHAR(200) NOT NULL,
    date DATE NOT NULL,
    venue VARCHAR(200) NOT NULL,
    hall_seats INT NOT NULL,
    time_zone VARCHAR(64) NOT NULL,
    ${STD}
  )`,

  `CREATE TABLE divisions (
    event_id CHAR(36) NOT NULL,
    id VARCHAR(32) NOT NULL,
    name VARCHAR(120) NOT NULL,
    call_time CHAR(5) NOT NULL,
    sort INT NOT NULL,
    ${STD},
    PRIMARY KEY (event_id, id),
    FOREIGN KEY (event_id) REFERENCES events(id)
  )`,

  `CREATE TABLE team_members (
    id CHAR(36) PRIMARY KEY,
    event_id CHAR(36) NOT NULL,
    division_id VARCHAR(32) NOT NULL,
    name VARCHAR(120) NOT NULL,
    role VARCHAR(120) NOT NULL,
    kind ENUM('BINI','Intern','Vendor') NOT NULL,
    phone VARCHAR(32) NOT NULL DEFAULT '',
    call_time CHAR(5) NOT NULL,
    is_lead BOOLEAN NOT NULL DEFAULT FALSE,
    is_deputy BOOLEAN NOT NULL DEFAULT FALSE,
    arrived_at DATETIME(6) NULL,
    meal_at DATETIME(6) NULL,
    sort INT NOT NULL DEFAULT 0,
    ${STD},
    FOREIGN KEY (event_id, division_id) REFERENCES divisions(event_id, id),
    INDEX (event_id, division_id)
  )`,

  `CREATE TABLE users (
    id CHAR(36) PRIMARY KEY,
    event_id CHAR(36) NOT NULL,
    email VARCHAR(190) NOT NULL UNIQUE,
    name VARCHAR(120) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role ENUM('founder','producer','desk','volunteer','vendor') NOT NULL,
    team_member_id CHAR(36) NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    failed_logins INT NOT NULL DEFAULT 0,
    locked_until DATETIME(6) NULL,
    ${STD},
    FOREIGN KEY (event_id) REFERENCES events(id),
    FOREIGN KEY (team_member_id) REFERENCES team_members(id)
  )`,

  `CREATE TABLE sessions (
    id CHAR(36) PRIMARY KEY,
    token_hash CHAR(64) NOT NULL UNIQUE,
    user_id CHAR(36) NOT NULL,
    role VARCHAR(16) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    last_seen_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    expires_at DATETIME(6) NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,

  `CREATE TABLE guests (
    id CHAR(36) PRIMARY KEY,
    event_id CHAR(36) NOT NULL,
    group_key ENUM('inf','int','biz','fam') NOT NULL,
    role VARCHAR(120) NOT NULL DEFAULT '',
    name VARCHAR(120) NOT NULL,
    phone VARCHAR(32) NOT NULL DEFAULT '',
    handle VARCHAR(120) NOT NULL DEFAULT '',
    followers INT NULL,
    score INT NULL,
    reply ENUM('confirmed','pending','waitlist','declined') NOT NULL,
    pass_code VARCHAR(20) NOT NULL,
    pass_version INT NOT NULL DEFAULT 1,
    diet ENUM('Veg','Non-veg','Jain') NOT NULL,
    vehicle_type ENUM('4W','2W') NULL,
    vehicle_number VARCHAR(32) NULL,
    release_signed_at DATETIME(6) NULL,
    release_signed_by CHAR(36) NULL,
    checked_in_at DATETIME(6) NULL,
    checked_in_by CHAR(36) NULL,
    snack_served_at DATETIME(6) NULL,
    snack_served_by CHAR(36) NULL,
    do_not_contact BOOLEAN NOT NULL DEFAULT FALSE,
    notes TEXT NULL,
    sort INT NOT NULL DEFAULT 0,
    deleted_at DATETIME(6) NULL,
    ${STD},
    FOREIGN KEY (event_id) REFERENCES events(id),
    UNIQUE (event_id, pass_code),
    INDEX (event_id, reply),
    INDEX (event_id, name)
  )`,

  `CREATE TABLE seats (
    event_id CHAR(36) NOT NULL,
    id VARCHAR(4) NOT NULL,
    row_letter CHAR(1) NOT NULL,
    col INT NOT NULL,
    zone ENUM('inf','int','biz','fam','crew','buf') NOT NULL,
    PRIMARY KEY (event_id, id),
    UNIQUE (event_id, row_letter, col),
    FOREIGN KEY (event_id) REFERENCES events(id)
  )`,

  // A seat holds one person and a guest holds one seat: both are unique.
  `CREATE TABLE seat_assignments (
    event_id CHAR(36) NOT NULL,
    seat_id VARCHAR(4) NOT NULL,
    guest_id CHAR(36) NOT NULL,
    assigned_by CHAR(36) NULL,
    ${STD},
    PRIMARY KEY (event_id, seat_id),
    UNIQUE (guest_id),
    FOREIGN KEY (event_id, seat_id) REFERENCES seats(event_id, id),
    FOREIGN KEY (guest_id) REFERENCES guests(id)
  )`,

  `CREATE TABLE hamper_kits (
    event_id CHAR(36) NOT NULL,
    kit_key ENUM('inf','int','biz','fam') NOT NULL,
    label VARCHAR(120) NOT NULL,
    group_key ENUM('inf','int','biz','fam') NOT NULL,
    per_unit VARCHAR(60) NOT NULL DEFAULT '',
    ordered INT NOT NULL DEFAULT 0,
    received INT NOT NULL DEFAULT 0,
    packed INT NOT NULL DEFAULT 0,
    sort INT NOT NULL DEFAULT 0,
    ${STD},
    PRIMARY KEY (event_id, kit_key),
    FOREIGN KEY (event_id) REFERENCES events(id)
  )`,

  `CREATE TABLE hamper_components (
    id CHAR(36) PRIMARY KEY,
    event_id CHAR(36) NOT NULL,
    name VARCHAR(200) NOT NULL,
    used_for VARCHAR(120) NOT NULL,
    needed INT NOT NULL DEFAULT 0,
    received INT NOT NULL DEFAULT 0,
    sort INT NOT NULL DEFAULT 0,
    ${STD},
    FOREIGN KEY (event_id) REFERENCES events(id)
  )`,

  // Only one active (not voided) hamper per guest: active_guest_id is NULL once voided,
  // and NULLs do not clash in a UNIQUE index.
  `CREATE TABLE hamper_issues (
    id CHAR(36) PRIMARY KEY,
    event_id CHAR(36) NOT NULL,
    guest_id CHAR(36) NOT NULL,
    kit_key ENUM('inf','int','biz','fam') NOT NULL,
    issued_at DATETIME(6) NOT NULL,
    issued_by CHAR(36) NULL,
    voided_at DATETIME(6) NULL,
    voided_by CHAR(36) NULL,
    active_guest_id CHAR(36) AS (IF(voided_at IS NULL, guest_id, NULL)) STORED,
    ${STD},
    UNIQUE (active_guest_id),
    INDEX (event_id, kit_key),
    FOREIGN KEY (guest_id) REFERENCES guests(id)
  )`,

  `CREATE TABLE parking_zones (
    event_id CHAR(36) NOT NULL,
    id VARCHAR(8) NOT NULL,
    label VARCHAR(120) NOT NULL,
    prefix VARCHAR(4) NOT NULL,
    slot_count INT NOT NULL,
    is_vip BOOLEAN NOT NULL DEFAULT FALSE,
    sort INT NOT NULL DEFAULT 0,
    PRIMARY KEY (event_id, id),
    FOREIGN KEY (event_id) REFERENCES events(id)
  )`,

  `CREATE TABLE parking_slots (
    event_id CHAR(36) NOT NULL,
    code VARCHAR(8) NOT NULL,
    zone_id VARCHAR(8) NULL,
    capacity INT NOT NULL DEFAULT 1,
    is_reserved BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (event_id, code),
    FOREIGN KEY (event_id) REFERENCES events(id)
  )`,

  // One vehicle per slot, except the two-wheeler bay (capacity checked under a lock).
  // A person holds one slot.
  `CREATE TABLE parking_assignments (
    id CHAR(36) PRIMARY KEY,
    event_id CHAR(36) NOT NULL,
    slot_code VARCHAR(8) NOT NULL,
    owner_kind ENUM('guest','team') NOT NULL,
    owner_id CHAR(36) NOT NULL,
    vehicle_number VARCHAR(32) NULL,
    assigned_by CHAR(36) NULL,
    single_slot VARCHAR(8) AS (IF(slot_code = '2W', NULL, slot_code)) STORED,
    ${STD},
    UNIQUE (event_id, single_slot),
    UNIQUE (event_id, owner_kind, owner_id),
    FOREIGN KEY (event_id, slot_code) REFERENCES parking_slots(event_id, code)
  )`,

  `CREATE TABLE tasks (
    id CHAR(36) PRIMARY KEY,
    event_id CHAR(36) NOT NULL,
    title VARCHAR(300) NOT NULL,
    area VARCHAR(16) NOT NULL,
    division_id VARCHAR(32) NOT NULL,
    owner_id CHAR(36) NULL,
    days_before INT NOT NULL,
    status ENUM('To do','In progress','Blocked','Done') NOT NULL,
    priority ENUM('High','Medium','Low') NOT NULL,
    note TEXT NULL,
    blocked_reason TEXT NULL,
    blocked_at DATETIME(6) NULL,
    completed_at DATETIME(6) NULL,
    sort INT NOT NULL DEFAULT 0,
    ${STD},
    FOREIGN KEY (event_id) REFERENCES events(id),
    INDEX (event_id, status),
    INDEX (event_id, division_id)
  )`,

  `CREATE TABLE vendors (
    id CHAR(36) PRIMARY KEY,
    event_id CHAR(36) NOT NULL,
    category VARCHAR(120) NOT NULL,
    name VARCHAR(200) NOT NULL,
    contact VARCHAR(120) NOT NULL DEFAULT '',
    status ENUM('Enquiry','Quote awaited','Quoted','Booked','Advance paid','Confirmed on site') NOT NULL,
    quote BIGINT NULL,
    advance BIGINT NULL,
    days_before INT NOT NULL,
    notes TEXT NULL,
    sort INT NOT NULL DEFAULT 0,
    ${STD},
    FOREIGN KEY (event_id) REFERENCES events(id)
  )`,

  `CREATE TABLE budget_lines (
    id CHAR(36) PRIMARY KEY,
    event_id CHAR(36) NOT NULL,
    category VARCHAR(200) NOT NULL,
    planned BIGINT NULL,
    paid BIGINT NULL,
    note TEXT NULL,
    sort INT NOT NULL DEFAULT 0,
    ${STD},
    FOREIGN KEY (event_id) REFERENCES events(id)
  )`,

  `CREATE TABLE run_of_show_items (
    id CHAR(36) PRIMARY KEY,
    event_id CHAR(36) NOT NULL,
    start_at DATETIME(6) NOT NULL,
    minutes INT NOT NULL,
    segment VARCHAR(300) NOT NULL,
    who VARCHAR(200) NOT NULL DEFAULT '',
    note TEXT NULL,
    kind ENUM('prep','guest','show','break') NOT NULL,
    ${STD},
    FOREIGN KEY (event_id) REFERENCES events(id),
    INDEX (event_id, start_at)
  )`,

  `CREATE TABLE content_pieces (
    id CHAR(36) PRIMARY KEY,
    event_id CHAR(36) NOT NULL,
    name VARCHAR(200) NOT NULL,
    kind VARCHAR(40) NOT NULL,
    status ENUM('To do','In progress','Ready','Tested') NOT NULL,
    sort INT NOT NULL DEFAULT 0,
    ${STD},
    FOREIGN KEY (event_id) REFERENCES events(id)
  )`,

  `CREATE TABLE cameras (
    id CHAR(36) PRIMARY KEY,
    event_id CHAR(36) NOT NULL,
    number VARCHAR(4) NOT NULL,
    name VARCHAR(120) NOT NULL,
    position VARCHAR(200) NOT NULL,
    framing VARCHAR(300) NOT NULL,
    operator VARCHAR(120) NOT NULL DEFAULT '',
    card ENUM('Not formatted','Formatted','Recording','Backed up') NOT NULL,
    sort INT NOT NULL DEFAULT 0,
    ${STD},
    FOREIGN KEY (event_id) REFERENCES events(id)
  )`,

  `CREATE TABLE equipment_items (
    id CHAR(36) PRIMARY KEY,
    event_id CHAR(36) NOT NULL,
    category VARCHAR(60) NOT NULL,
    name VARCHAR(200) NOT NULL,
    state ENUM('Not packed','Packed','Loaded','On site','Returned') NOT NULL,
    sort INT NOT NULL DEFAULT 0,
    ${STD},
    FOREIGN KEY (event_id) REFERENCES events(id)
  )`,

  `CREATE TABLE tech_checks (
    id CHAR(36) PRIMARY KEY,
    event_id CHAR(36) NOT NULL,
    text VARCHAR(300) NOT NULL,
    passed BOOLEAN NOT NULL DEFAULT FALSE,
    sort INT NOT NULL DEFAULT 0,
    ${STD},
    FOREIGN KEY (event_id) REFERENCES events(id)
  )`,

  `CREATE TABLE stage_checks (
    event_id CHAR(36) NOT NULL,
    check_key VARCHAR(32) NOT NULL,
    label VARCHAR(200) NOT NULL,
    done BOOLEAN NOT NULL DEFAULT FALSE,
    sort INT NOT NULL DEFAULT 0,
    ${STD},
    PRIMARY KEY (event_id, check_key),
    FOREIGN KEY (event_id) REFERENCES events(id)
  )`,

  `CREATE TABLE issues (
    id CHAR(36) PRIMARY KEY,
    event_id CHAR(36) NOT NULL,
    area VARCHAR(60) NOT NULL,
    severity ENUM('Low','Medium','High','Critical') NOT NULL,
    text TEXT NOT NULL,
    owner VARCHAR(120) NOT NULL DEFAULT '',
    status ENUM('Open','In progress','Resolved') NOT NULL,
    note TEXT NULL,
    created_by CHAR(36) NULL,
    resolved_at DATETIME(6) NULL,
    ${STD},
    FOREIGN KEY (event_id) REFERENCES events(id),
    INDEX (event_id, status)
  )`,

  `CREATE TABLE message_templates (
    event_id CHAR(36) NOT NULL,
    template_key VARCHAR(32) NOT NULL,
    label VARCHAR(120) NOT NULL,
    body TEXT NOT NULL,
    sort INT NOT NULL DEFAULT 0,
    ${STD},
    PRIMARY KEY (event_id, template_key),
    FOREIGN KEY (event_id) REFERENCES events(id)
  )`,

  `CREATE TABLE messages (
    id CHAR(36) PRIMARY KEY,
    event_id CHAR(36) NOT NULL,
    name VARCHAR(200) NOT NULL,
    audience VARCHAR(120) NOT NULL,
    days_before INT NOT NULL,
    status ENUM('Not sent','Draft','Sent') NOT NULL,
    template_key VARCHAR(32) NULL,
    sort INT NOT NULL DEFAULT 0,
    ${STD},
    FOREIGN KEY (event_id) REFERENCES events(id)
  )`,

  // One row per message to one guest. A guest never gets the same message twice unless the
  // producer chooses "Send again" (a new batch).
  `CREATE TABLE message_log (
    id CHAR(36) PRIMARY KEY,
    event_id CHAR(36) NOT NULL,
    message_id CHAR(36) NOT NULL,
    guest_id CHAR(36) NOT NULL,
    batch INT NOT NULL DEFAULT 1,
    channel ENUM('whatsapp','sms','email') NOT NULL,
    status ENUM('Queued','Sent','Failed','Skipped') NOT NULL,
    reason VARCHAR(300) NULL,
    attempts INT NOT NULL DEFAULT 0,
    provider_id VARCHAR(120) NULL,
    sent_at DATETIME(6) NULL,
    ${STD},
    UNIQUE (message_id, guest_id, batch),
    INDEX (event_id, status),
    FOREIGN KEY (message_id) REFERENCES messages(id),
    FOREIGN KEY (guest_id) REFERENCES guests(id)
  )`,

  // Friendly history for the live feed: check-in, snack, hamper, release, seat, with undo rows.
  `CREATE TABLE activity_log (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    event_id CHAR(36) NOT NULL,
    guest_id CHAR(36) NULL,
    kind VARCHAR(40) NOT NULL,
    at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    by_user CHAR(36) NULL,
    note VARCHAR(300) NULL,
    INDEX (event_id, at),
    INDEX (guest_id)
  )`,

  // Who changed what. Append-only: rows are never updated or deleted. Phones are stored masked.
  `CREATE TABLE audit_log (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    event_id CHAR(36) NULL,
    user_id CHAR(36) NULL,
    action VARCHAR(60) NOT NULL,
    table_name VARCHAR(60) NOT NULL,
    record_id VARCHAR(64) NULL,
    before_json JSON NULL,
    after_json JSON NULL,
    at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    ip VARCHAR(64) NULL,
    INDEX (event_id, at)
  )`,

  // Makes retries and offline sync safe: a repeated key returns the first answer (guide B6).
  `CREATE TABLE processed_operations (
    client_operation_id VARCHAR(80) NOT NULL,
    user_id CHAR(36) NOT NULL,
    status_code INT NOT NULL,
    result_json JSON NOT NULL,
    at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (client_operation_id)
  )`,
];

export async function up(db: Kysely<unknown>) {
  for (const t of TABLES) await sql.raw(t).execute(db);
}

export async function down(db: Kysely<unknown>) {
  const names = TABLES.map((t) => /CREATE TABLE (\w+)/.exec(t)![1]).reverse();
  for (const n of names) await sql.raw(`DROP TABLE IF EXISTS ${n}`).execute(db);
}
