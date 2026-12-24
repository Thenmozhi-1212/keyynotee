// Database rows → the shapes in @keynote/shared/types. The backend returns exactly these shapes.
// Phone masking happens here, while the response is built, so a masked number never leaves the server.
import type { Selectable } from 'kysely';
import type { Guest, Task, TeamMember, Vendor, BudgetLine, Issue, RunOfShowItem, Division, EventInfo, HamperKit, HamperComponent } from '@keynote/shared/types';
import { maskPhone } from '@keynote/shared/format';
import { seesFullPhones } from '@keynote/shared/permissions';
import { istParts } from '@keynote/shared/dates';
import type { Db, Tx } from '../db';
import type { Database, Role } from '../db/schema';
import { makePassToken } from '../lib/passToken';

/** ISO date-time or undefined (the JSON then leaves the field out, as the screens expect). */
export const iso = (d: Date | null | undefined) => (d ? d.toISOString() : undefined);
const opt = <T>(v: T | null | undefined) => (v == null ? undefined : v);

export interface View {
  role: Role;
  eventId: string;
  passSecret: string;
}

const phoneFor = (view: View, phone: string) => (seesFullPhones(view.role) ? phone : maskPhone(phone));
const HANDS_OUT_PASSES: Role[] = ['founder', 'producer', 'desk'];

/** Guests with their seat and active hamper. Removed guests are never listed. */
export const guestRows = (db: Db | Tx, eventId: string) =>
  db
    .selectFrom('guests as g')
    .leftJoin('seat_assignments as sa', 'sa.guest_id', 'g.id')
    .leftJoin('hamper_issues as hi', 'hi.active_guest_id', 'g.id')
    .leftJoin('users as hu', 'hu.id', 'hi.issued_by')
    .selectAll('g')
    .select(['sa.seat_id', 'hi.issued_at as hamper_at', 'hi.kit_key as hamper_kit', 'hu.name as hamper_by'])
    .where('g.event_id', '=', eventId)
    .where('g.deleted_at', 'is', null);

export type GuestRow = Awaited<ReturnType<ReturnType<typeof guestRows>['executeTakeFirstOrThrow']>>;

export function toGuest(r: GuestRow, view: View): Guest {
  return {
    id: r.id,
    group: r.group_key,
    role: r.role,
    name: r.name,
    phone: phoneFor(view, r.phone),
    handle: r.handle,
    followers: opt(r.followers),
    score: opt(r.score),
    reply: r.reply,
    passCode: r.pass_code,
    seatId: opt(r.seat_id),
    diet: r.diet,
    vehicle: r.vehicle_type ? { type: r.vehicle_type, number: opt(r.vehicle_number) } : undefined,
    releaseSignedAt: iso(r.release_signed_at),
    checkedInAt: iso(r.checked_in_at),
    snackServedAt: iso(r.snack_served_at),
    hamper: r.hamper_at && r.hamper_kit ? { issuedAt: r.hamper_at.toISOString(), issuedBy: r.hamper_by ?? 'Sample data', kit: r.hamper_kit } : undefined,
    notes: r.notes ?? '',
    passToken: HANDS_OUT_PASSES.includes(view.role) ? makePassToken(view.passSecret, view.eventId, r.pass_code, r.pass_version) : undefined,
  };
}

export async function loadGuest(db: Db | Tx, view: View, id: string): Promise<Guest> {
  return toGuest(await guestRows(db, view.eventId).where('g.id', '=', id).executeTakeFirstOrThrow(), view);
}

export const toTask = (r: Selectable<Database['tasks']>): Task => ({
  id: r.id,
  title: r.title,
  area: r.area,
  daysBefore: r.days_before,
  status: r.status,
  priority: r.priority,
  divisionId: r.division_id,
  ownerId: opt(r.owner_id),
  note: r.note ?? '',
  blockedReason: opt(r.blocked_reason),
  completedAt: iso(r.completed_at),
});

export const toMember = (r: Selectable<Database['team_members']>, view: View): TeamMember => ({
  id: r.id,
  divisionId: r.division_id,
  name: r.name,
  role: r.role,
  kind: r.kind,
  phone: phoneFor(view, r.phone),
  callTime: r.call_time,
  isLead: !!r.is_lead,
  isDeputy: !!r.is_deputy,
  arrivedAt: iso(r.arrived_at),
  mealAt: iso(r.meal_at),
});

export const toVendor = (r: Selectable<Database['vendors']>): Vendor => ({
  id: r.id,
  category: r.category,
  name: r.name,
  contact: r.contact,
  status: r.status,
  quote: r.quote,
  advance: r.advance,
  daysBefore: r.days_before,
  notes: r.notes ?? '',
});

export const toBudgetLine = (r: Selectable<Database['budget_lines']>): BudgetLine => ({ id: r.id, category: r.category, planned: r.planned, paid: r.paid, note: r.note ?? '' });

export const toIssue = (r: Selectable<Database['issues']>): Issue => ({
  id: r.id,
  area: r.area,
  severity: r.severity,
  text: r.text,
  owner: r.owner,
  status: r.status,
  createdAt: iso(r.created_at),
  note: r.note ?? '',
});

const pad = (n: number) => String(n).padStart(2, '0');
/** A UTC instant → "HH:MM" in India time, the way the run of show is read. */
export const hhmmIst = (d: Date) => {
  const m = istParts(d).min;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
};

export const toShowItem = (r: Selectable<Database['run_of_show_items']>): RunOfShowItem => ({
  id: r.id,
  start: hhmmIst(r.start_at),
  minutes: r.minutes,
  segment: r.segment,
  who: r.who,
  note: r.note ?? '',
  kind: r.kind,
});

export const toDivision = (r: Selectable<Database['divisions']>): Division => ({ id: r.id, name: r.name, callTime: r.call_time, sort: r.sort });

export const toEvent = (r: Selectable<Database['events']>): EventInfo => ({ name: r.name, date: r.date, venue: r.venue, hallSeats: r.hall_seats, timeZone: r.time_zone });

export const toKit = (r: Selectable<Database['hamper_kits']>): HamperKit => ({ key: r.kit_key, label: r.label, group: r.group_key, perUnit: r.per_unit, ordered: r.ordered, received: r.received, packed: r.packed });

export const toComponent = (r: Selectable<Database['hamper_components']>): HamperComponent => ({ id: r.id, name: r.name, usedFor: r.used_for, needed: r.needed, received: r.received });
