// Every record shape lives here once. These match the prototype's sample data,
// with the guide's two upgrades: ids are text (UUID) and times are full ISO date-times.
// The backend must return exactly these shapes.

export type GroupKey = 'inf' | 'int' | 'biz' | 'fam'; // influencer, intern, business, friends
export type Reply = 'confirmed' | 'pending' | 'waitlist' | 'declined';
export type Diet = 'Veg' | 'Non-veg' | 'Jain';
export type KitKey = GroupKey; // the influencer kit also covers models
export type ZoneKey = GroupKey | 'crew' | 'buf';
export type RoleKey = 'founder' | 'producer' | 'desk' | 'volunteer' | 'vendor';

export interface Guest {
  id: string;
  group: GroupKey;
  role: string; // 'Food creator', 'Restaurant owner', 'Model' ...
  name: string;
  phone: string; // full number; the API masks it for some roles
  handle?: string; // Instagram
  followers?: number;
  score?: number; // influencer score out of 10
  reply: Reply;
  passCode: string; // W2F-INF-014, what people read out
  seatId?: string; // 'A4'
  diet: Diet;
  vehicle?: { type: '4W' | '2W'; number?: string };
  releaseSignedAt?: string; // ISO date-time
  checkedInAt?: string;
  snackServedAt?: string;
  hamper?: { issuedAt: string; issuedBy: string; kit: KitKey };
  notes?: string;
  deletedAt?: string; // guests are never hard-deleted
  passToken?: string; // the signed token inside the QR; sent only to roles that hand out passes
}

export type AreaKey = string; // 'ven', 'inv', ... the list is kept in settings
export type TaskStatus = 'To do' | 'In progress' | 'Blocked' | 'Done';
export type Priority = 'High' | 'Medium' | 'Low';
export interface Task {
  id: string;
  title: string;
  area: AreaKey;
  daysBefore: number; // T-minus; negative = after the event
  status: TaskStatus;
  priority: Priority;
  divisionId: string;
  ownerId?: string;
  note?: string;
  blockedReason?: string; // required when the status is Blocked
  completedAt?: string;
}

export interface Division { id: string; name: string; callTime: string /* HH:MM local */; sort: number }

export interface TeamMember {
  id: string;
  divisionId: string;
  name: string;
  role: string;
  kind: 'BINI' | 'Intern' | 'Vendor';
  phone: string;
  callTime: string; // HH:MM local event time
  isLead: boolean;
  isDeputy: boolean;
  arrivedAt?: string;
  mealAt?: string;
}

export interface Seat { id: string; row: string; col: number; zone: ZoneKey }

export interface ParkingZone { id: string; label: string; count: number; prefix: string; vip: boolean }
export interface ParkingAssignment {
  slot: string; // 'A01', or '2W' for the two-wheeler bay
  ownerKind: 'guest' | 'team';
  ownerId: string;
  vehicleNumber?: string;
}

export type Severity = 'Low' | 'Medium' | 'High' | 'Critical';
export type IssueStatus = 'Open' | 'In progress' | 'Resolved';
export interface Issue {
  id: string;
  area: string;
  severity: Severity;
  text: string;
  owner: string; // division name
  status: IssueStatus;
  createdAt?: string; // empty for the sample rows
  note?: string;
}

export const VENDOR_STATUSES = ['Enquiry', 'Quote awaited', 'Quoted', 'Booked', 'Advance paid', 'Confirmed on site'] as const;
export type VendorStatus = (typeof VENDOR_STATUSES)[number];
export interface Vendor {
  id: string;
  category: string;
  name: string;
  contact: string;
  status: VendorStatus;
  quote: number | null; // whole rupees
  advance: number | null;
  daysBefore: number; // book by = event date minus this
  notes: string;
}

export interface BudgetLine { id: string; category: string; planned: number | null; paid: number | null; note: string }

export interface HamperKit { key: KitKey; label: string; group: GroupKey; perUnit: string; ordered: number; received: number; packed: number }
export interface HamperComponent { id: string; name: string; usedFor: string; needed: number; received: number }

export type ContentStatus = 'To do' | 'In progress' | 'Ready' | 'Tested';
export interface ContentPiece { id: string; name: string; kind: string; status: ContentStatus }

export type CardStatus = 'Not formatted' | 'Formatted' | 'Recording' | 'Backed up';
export interface Camera { id: string; number: string; name: string; position: string; framing: string; operator: string; card: CardStatus }

export type EquipState = 'Not packed' | 'Packed' | 'Loaded' | 'On site' | 'Returned';
export interface EquipmentItem { id: string; category: string; name: string; state: EquipState }

export interface TechCheck { id: string; text: string; passed: boolean }
export interface StageCheck { key: string; label: string; done: boolean }

export type MessageStatus = 'Not sent' | 'Draft' | 'Sent';
export interface Message {
  id: string;
  name: string;
  to: string;
  daysBefore: number;
  status: MessageStatus;
  /** What happened to each guest's copy, once sending has started. */
  log?: { queued: number; sent: number; failed: number; skipped: number };
}
export interface MessageTemplate { key: string; label: string; body: string }

export type ShowKind = 'prep' | 'guest' | 'show' | 'break';
export interface RunOfShowItem {
  id: string;
  start: string; // HH:MM local event time (the backend stores a full UTC date-time)
  minutes: number;
  segment: string;
  who: string;
  note: string;
  kind: ShowKind;
}

export interface EventInfo { name: string; date: string /* YYYY-MM-DD */; venue: string; hallSeats: number; timeZone: string }

export interface GroupInfo { label: string; short: string; target: number; zone: string }

export interface ApiError { code: string; message: string; details?: Record<string, unknown> }

export interface SessionUser { id: string; name: string; email: string; role: RoleKey; teamMemberId: string | null }
export interface Session { user: SessionUser; training: boolean }
