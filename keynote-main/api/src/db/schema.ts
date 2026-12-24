// The shape of every table, for typed queries. Keep in step with the migrations.
// DATETIME columns arrive as JS Dates in UTC; DATE columns arrive as 'YYYY-MM-DD' text.
import type { ColumnType, Generated } from 'kysely';

type Std = {
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  row_version: Generated<number>;
};
/** MySQL BOOLEAN is TINYINT(1): read as 0 or 1, written as a boolean. */
type Bool = ColumnType<number, boolean | undefined, boolean>;
type Time = Date | null;
type GroupKey = 'inf' | 'int' | 'biz' | 'fam';

export interface EventsTable extends Std {
  id: string;
  name: string;
  date: string;
  venue: string;
  hall_seats: number;
  time_zone: string;
}

export interface DivisionsTable extends Std {
  event_id: string;
  id: string;
  name: string;
  call_time: string;
  sort: number;
}

export interface TeamMembersTable extends Std {
  id: string;
  event_id: string;
  division_id: string;
  name: string;
  role: string;
  kind: 'BINI' | 'Intern' | 'Vendor';
  phone: string;
  call_time: string;
  is_lead: Bool;
  is_deputy: Bool;
  arrived_at: Time;
  meal_at: Time;
  sort: Generated<number>;
}

export type Role = 'founder' | 'producer' | 'desk' | 'volunteer' | 'vendor';

export interface UsersTable extends Std {
  id: string;
  event_id: string;
  email: string;
  name: string;
  password_hash: string;
  role: Role;
  team_member_id: string | null;
  is_active: Bool;
  failed_logins: Generated<number>;
  locked_until: Time;
  /** Empty password_hash and a live invite = waiting for the person to set their password. */
  invite_token_hash: string | null;
  invite_expires_at: Time;
}

export interface SessionsTable {
  id: string;
  token_hash: string;
  user_id: string;
  role: string;
  created_at: Generated<Date>;
  last_seen_at: Generated<Date>;
  expires_at: Date;
}

export interface GuestsTable extends Std {
  id: string;
  event_id: string;
  group_key: GroupKey;
  role: string;
  name: string;
  phone: string;
  handle: string;
  followers: number | null;
  score: number | null;
  reply: 'confirmed' | 'pending' | 'waitlist' | 'declined';
  pass_code: string;
  pass_version: Generated<number>;
  diet: 'Veg' | 'Non-veg' | 'Jain';
  vehicle_type: '4W' | '2W' | null;
  vehicle_number: string | null;
  release_signed_at: Time;
  release_signed_by: string | null;
  checked_in_at: Time;
  checked_in_by: string | null;
  snack_served_at: Time;
  snack_served_by: string | null;
  do_not_contact: Bool;
  notes: string | null;
  sort: Generated<number>;
  deleted_at: Time;
}

export interface SeatsTable {
  event_id: string;
  id: string;
  row_letter: string;
  col: number;
  zone: GroupKey | 'crew' | 'buf';
}

export interface SeatAssignmentsTable extends Std {
  event_id: string;
  seat_id: string;
  guest_id: string;
  assigned_by: string | null;
}

export interface HamperKitsTable extends Std {
  event_id: string;
  kit_key: GroupKey;
  label: string;
  group_key: GroupKey;
  per_unit: string;
  ordered: number;
  received: number;
  packed: number;
  sort: number;
}

export interface HamperComponentsTable extends Std {
  id: string;
  event_id: string;
  name: string;
  used_for: string;
  needed: number;
  received: number;
  sort: number;
}

export interface HamperIssuesTable extends Std {
  id: string;
  event_id: string;
  guest_id: string;
  kit_key: GroupKey;
  issued_at: Date;
  issued_by: string | null;
  voided_at: Time;
  voided_by: string | null;
  active_guest_id: ColumnType<string | null, never, never>;
}

export interface ParkingZonesTable {
  event_id: string;
  id: string;
  label: string;
  prefix: string;
  slot_count: number;
  is_vip: Bool;
  sort: number;
}

export interface ParkingSlotsTable {
  event_id: string;
  code: string;
  zone_id: string | null;
  capacity: number;
  is_reserved: Bool;
}

export interface ParkingAssignmentsTable extends Std {
  id: string;
  event_id: string;
  slot_code: string;
  owner_kind: 'guest' | 'team';
  owner_id: string;
  vehicle_number: string | null;
  assigned_by: string | null;
  single_slot: ColumnType<string | null, never, never>;
}

export interface TasksTable extends Std {
  id: string;
  event_id: string;
  title: string;
  area: string;
  division_id: string;
  owner_id: string | null;
  days_before: number;
  status: 'To do' | 'In progress' | 'Blocked' | 'Done';
  priority: 'High' | 'Medium' | 'Low';
  note: string | null;
  blocked_reason: string | null;
  blocked_at: Time;
  completed_at: Time;
  sort: Generated<number>;
}

export interface VendorsTable extends Std {
  id: string;
  event_id: string;
  category: string;
  name: string;
  contact: string;
  status: 'Enquiry' | 'Quote awaited' | 'Quoted' | 'Booked' | 'Advance paid' | 'Confirmed on site';
  quote: number | null;
  advance: number | null;
  days_before: number;
  notes: string | null;
  sort: Generated<number>;
}

export interface BudgetLinesTable extends Std {
  id: string;
  event_id: string;
  category: string;
  planned: number | null;
  paid: number | null;
  note: string | null;
  sort: Generated<number>;
}

export interface RunOfShowItemsTable extends Std {
  id: string;
  event_id: string;
  start_at: Date;
  minutes: number;
  segment: string;
  who: string;
  note: string | null;
  kind: 'prep' | 'guest' | 'show' | 'break';
}

export interface ContentPiecesTable extends Std {
  id: string;
  event_id: string;
  name: string;
  kind: string;
  status: 'To do' | 'In progress' | 'Ready' | 'Tested';
  sort: number;
}

export interface CamerasTable extends Std {
  id: string;
  event_id: string;
  number: string;
  name: string;
  position: string;
  framing: string;
  operator: string;
  card: 'Not formatted' | 'Formatted' | 'Recording' | 'Backed up';
  sort: number;
}

export interface EquipmentItemsTable extends Std {
  id: string;
  event_id: string;
  category: string;
  name: string;
  state: 'Not packed' | 'Packed' | 'Loaded' | 'On site' | 'Returned';
  sort: number;
}

export interface TechChecksTable extends Std {
  id: string;
  event_id: string;
  text: string;
  passed: Bool;
  sort: number;
}

export interface StageChecksTable extends Std {
  event_id: string;
  check_key: string;
  label: string;
  done: Bool;
  sort: number;
}

export interface IssuesTable extends Std {
  id: string;
  event_id: string;
  area: string;
  severity: 'Low' | 'Medium' | 'High' | 'Critical';
  text: string;
  owner: string;
  status: 'Open' | 'In progress' | 'Resolved';
  note: string | null;
  created_by: string | null;
  resolved_at: Time;
}

export interface MessageTemplatesTable extends Std {
  event_id: string;
  template_key: string;
  label: string;
  body: string;
  sort: number;
}

export interface MessagesTable extends Std {
  id: string;
  event_id: string;
  name: string;
  audience: string;
  days_before: number;
  status: 'Not sent' | 'Draft' | 'Sent';
  template_key: string | null;
  sort: number;
}

export interface MessageLogTable extends Std {
  id: string;
  event_id: string;
  message_id: string;
  guest_id: string;
  batch: number;
  channel: 'whatsapp' | 'sms' | 'email';
  status: 'Queued' | 'Sent' | 'Failed' | 'Skipped';
  reason: string | null;
  attempts: Generated<number>;
  provider_id: string | null;
  sent_at: Time;
}

export interface ActivityLogTable {
  id: Generated<number>;
  event_id: string;
  guest_id: string | null;
  kind: string;
  at: Generated<Date>;
  by_user: string | null;
  note: string | null;
}

export interface AuditLogTable {
  id: Generated<number>;
  event_id: string | null;
  user_id: string | null;
  action: string;
  table_name: string;
  record_id: string | null;
  before_json: string | null;
  after_json: string | null;
  at: Generated<Date>;
  ip: string | null;
}

export interface ProcessedOperationsTable {
  client_operation_id: string;
  user_id: string;
  status_code: number;
  result_json: ColumnType<unknown, string, string>;
  at: Generated<Date>;
}

export interface Database {
  events: EventsTable;
  divisions: DivisionsTable;
  team_members: TeamMembersTable;
  users: UsersTable;
  sessions: SessionsTable;
  guests: GuestsTable;
  seats: SeatsTable;
  seat_assignments: SeatAssignmentsTable;
  hamper_kits: HamperKitsTable;
  hamper_components: HamperComponentsTable;
  hamper_issues: HamperIssuesTable;
  parking_zones: ParkingZonesTable;
  parking_slots: ParkingSlotsTable;
  parking_assignments: ParkingAssignmentsTable;
  tasks: TasksTable;
  vendors: VendorsTable;
  budget_lines: BudgetLinesTable;
  run_of_show_items: RunOfShowItemsTable;
  content_pieces: ContentPiecesTable;
  cameras: CamerasTable;
  equipment_items: EquipmentItemsTable;
  tech_checks: TechChecksTable;
  stage_checks: StageChecksTable;
  issues: IssuesTable;
  message_templates: MessageTemplatesTable;
  messages: MessagesTable;
  message_log: MessageLogTable;
  activity_log: ActivityLogTable;
  audit_log: AuditLogTable;
  processed_operations: ProcessedOperationsTable;
}
