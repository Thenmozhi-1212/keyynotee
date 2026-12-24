// Seeding: from an empty database, one command builds the sample event (12 divisions, 120 seats,
// 4 hamper kits, 12 components, parking slots, tasks, run of show ...). A second run changes nothing.
import { randomUUID } from 'node:crypto';
import { istInstant, istIso, toMin } from '@keynote/shared/dates';
import { SEATS } from '@keynote/shared/seating';
import { TWO_WHEELER_CAPACITY } from '@keynote/shared/constants';
import type { Db, Tx } from './index';
import type { Role } from './schema';
import { inTx } from './tx';
import { sampleData, demoActivity, TEMPLATES, PARK_ZONES, type Db as Sample } from './sampleData';
import { guestRows, toGuest } from '../modules/dto';
import { hashPassword } from '../lib/passwords';
import { DEMO_PASSWORD } from '../http/auth';

/** The sample event's id, fixed so links and tests can rely on it. */
export const SAMPLE_EVENT_ID = '7e1d2026-1114-4000-8000-000000000001';

const at = (iso: string | undefined) => (iso ? new Date(iso) : null);

async function insertSample(tx: Tx, eventId: string, s: Sample) {
  const ev = { event_id: eventId };
  await tx.insertInto('divisions').values(s.divisions.map((d) => ({ ...ev, id: d.id, name: d.name, call_time: d.callTime, sort: d.sort }))).execute();
  await tx
    .insertInto('team_members')
    .values(s.team.map((t, i) => ({ ...ev, id: t.id, division_id: t.divisionId, name: t.name, role: t.role, kind: t.kind, phone: t.phone, call_time: t.callTime, is_lead: t.isLead, is_deputy: t.isDeputy, arrived_at: at(t.arrivedAt), meal_at: at(t.mealAt), sort: i })))
    .execute();
  await tx
    .insertInto('guests')
    .values(
      s.guests.map((g, i) => ({
        ...ev,
        id: g.id,
        group_key: g.group,
        role: g.role,
        name: g.name,
        phone: g.phone,
        handle: g.handle ?? '',
        followers: g.followers ?? null,
        score: g.score ?? null,
        reply: g.reply,
        pass_code: g.passCode,
        diet: g.diet,
        vehicle_type: g.vehicle?.type ?? null,
        vehicle_number: g.vehicle?.number ?? null,
        release_signed_at: at(g.releaseSignedAt),
        release_signed_by: null,
        checked_in_at: null,
        checked_in_by: null,
        snack_served_at: null,
        snack_served_by: null,
        notes: g.notes ?? '',
        deleted_at: null,
        sort: i,
      })),
    )
    .execute();
  await tx.insertInto('seats').values(SEATS.map((x) => ({ ...ev, id: x.id, row_letter: x.row, col: x.col, zone: x.zone }))).execute();
  const seated = s.guests.filter((g) => g.seatId);
  if (seated.length) await tx.insertInto('seat_assignments').values(seated.map((g) => ({ ...ev, seat_id: g.seatId!, guest_id: g.id, assigned_by: null }))).execute();
  await tx.insertInto('hamper_kits').values(s.hampers.map((k, i) => ({ ...ev, kit_key: k.key, label: k.label, group_key: k.group, per_unit: k.perUnit, ordered: k.ordered, received: k.received, packed: k.packed, sort: i }))).execute();
  await tx.insertInto('hamper_components').values(s.components.map((c, i) => ({ ...ev, id: c.id, name: c.name, used_for: c.usedFor, needed: c.needed, received: c.received, sort: i }))).execute();
  await tx.insertInto('parking_zones').values(PARK_ZONES.map((z, i) => ({ ...ev, id: z.id, label: z.label, prefix: z.prefix, slot_count: z.count, is_vip: z.vip, sort: i }))).execute();
  const slots: { event_id: string; code: string; zone_id: string | null; capacity: number; is_reserved: boolean }[] = PARK_ZONES.flatMap((z) =>
    Array.from({ length: z.count }, (_, i) => ({ ...ev, code: z.prefix + String(i + 1).padStart(2, '0'), zone_id: z.id, capacity: 1, is_reserved: false })),
  );
  slots.push({ ...ev, code: '2W', zone_id: null, capacity: TWO_WHEELER_CAPACITY, is_reserved: false });
  await tx.insertInto('parking_slots').values(slots).execute();
  if (s.parking.length) {
    await tx
      .insertInto('parking_assignments')
      .values(s.parking.map((p) => ({ ...ev, id: randomUUID(), slot_code: p.slot, owner_kind: p.ownerKind, owner_id: p.ownerId, vehicle_number: p.vehicleNumber ?? null, assigned_by: null })))
      .execute();
  }
  await tx
    .insertInto('tasks')
    .values(s.tasks.map((t, i) => ({ ...ev, id: t.id, title: t.title, area: t.area, division_id: t.divisionId, owner_id: t.ownerId ?? null, days_before: t.daysBefore, status: t.status, priority: t.priority, note: t.note ?? '', blocked_reason: t.status === 'Blocked' ? t.note || 'Waiting on someone outside the team' : null, blocked_at: null, completed_at: null, sort: i })))
    .execute();
  await tx
    .insertInto('vendors')
    .values(s.vendors.map((v, i) => ({ ...ev, id: v.id, category: v.category, name: v.name, contact: v.contact, status: v.status, quote: v.quote, advance: v.advance, days_before: v.daysBefore, notes: v.notes, sort: i })))
    .execute();
  await tx.insertInto('budget_lines').values(s.budget.map((b, i) => ({ ...ev, id: b.id, category: b.category, planned: b.planned, paid: b.paid, note: b.note, sort: i }))).execute();
  await tx
    .insertInto('run_of_show_items')
    .values(s.runOfShow.map((r) => ({ ...ev, id: r.id, start_at: istInstant(s.event.date, toMin(r.start)), minutes: r.minutes, segment: r.segment, who: r.who, note: r.note, kind: r.kind })))
    .execute();
  await tx.insertInto('content_pieces').values(s.content.map((c, i) => ({ ...ev, id: c.id, name: c.name, kind: c.kind, status: c.status, sort: i }))).execute();
  await tx.insertInto('cameras').values(s.cameras.map((c, i) => ({ ...ev, id: c.id, number: c.number, name: c.name, position: c.position, framing: c.framing, operator: c.operator, card: c.card, sort: i }))).execute();
  await tx.insertInto('equipment_items').values(s.equipment.map((e, i) => ({ ...ev, id: e.id, category: e.category, name: e.name, state: e.state, sort: i }))).execute();
  await tx.insertInto('tech_checks').values(s.tech.map((t, i) => ({ ...ev, id: t.id, text: t.text, passed: t.passed, sort: i }))).execute();
  await tx.insertInto('stage_checks').values(s.stage.map((c, i) => ({ ...ev, check_key: c.key, label: c.label, done: c.done, sort: i }))).execute();
  await tx.insertInto('issues').values(s.issues.map((x) => ({ ...ev, id: x.id, area: x.area, severity: x.severity, text: x.text, owner: x.owner, status: x.status, note: x.note ?? '', created_by: null, resolved_at: null }))).execute();
  await tx.insertInto('message_templates').values(TEMPLATES.map((t, i) => ({ ...ev, template_key: t.key, label: t.label, body: t.body, sort: i }))).execute();
  await tx.insertInto('messages').values(s.messages.map((m, i) => ({ ...ev, id: m.id, name: m.name, audience: m.to, days_before: m.daysBefore, status: m.status, template_key: m.template, sort: i }))).execute();
}

/** Tables holding the event's data, children first, so they can be emptied for a training reset. */
const EVENT_TABLES = [
  'message_log', 'messages', 'message_templates', 'activity_log', 'hamper_issues', 'seat_assignments', 'parking_assignments',
  'parking_slots', 'parking_zones', 'seats', 'hamper_components', 'hamper_kits', 'tasks', 'vendors', 'budget_lines',
  'run_of_show_items', 'content_pieces', 'cameras', 'equipment_items', 'tech_checks', 'stage_checks', 'issues', 'guests',
] as const;

/** The sample sign-ins for training mode, one per role. */
const DEMO_USERS: { email: string; name: string; role: Role; teamRole?: string }[] = [
  { email: 'founder@keynote.test', name: 'Founder (sample)', role: 'founder' },
  { email: 'producer@keynote.test', name: 'Event producer (sample)', role: 'producer', teamRole: 'Event producer (calls every cue)' },
  { email: 'desk@keynote.test', name: 'Check-in desk (sample)', role: 'desk', teamRole: 'QR check-in' },
  { email: 'volunteer@keynote.test', name: 'Volunteer (sample)', role: 'volunteer', teamRole: 'Usher' },
  { email: 'vendor@keynote.test', name: 'Vendor (sample)', role: 'vendor', teamRole: 'Director' },
];

/** Build the sample event if the database has none yet. Returns false when there was nothing to do. */
export async function seed(db: Db, opts: { demoUsers: boolean }): Promise<boolean> {
  const existing = await db.selectFrom('events').select('id').executeTakeFirst();
  if (existing) return false;
  const s = sampleData();
  await inTx(db, async (tx) => {
    await tx.insertInto('events').values({ id: SAMPLE_EVENT_ID, name: s.event.name, date: s.event.date, venue: s.event.venue, hall_seats: s.event.hallSeats, time_zone: s.event.timeZone }).execute();
    await insertSample(tx, SAMPLE_EVENT_ID, s);
    if (opts.demoUsers) {
      const hash = await hashPassword(DEMO_PASSWORD);
      for (const u of DEMO_USERS) {
        const tm = u.teamRole ? s.team.find((t) => t.role === u.teamRole) : undefined;
        await tx.insertInto('users').values({ id: randomUUID(), event_id: SAMPLE_EVENT_ID, email: u.email, name: u.name, password_hash: hash, role: u.role, team_member_id: tm?.id ?? null, is_active: true, locked_until: null }).execute();
      }
    }
  });
  return true;
}

/** Training mode: put every sample record back as it was. Users, sessions and the audit log are kept. */
export async function resetEventData(db: Db, eventId: string) {
  const s = sampleData();
  await inTx(db, async (tx) => {
    const links = await tx.selectFrom('users').select(['id', 'team_member_id']).where('event_id', '=', eventId).where('team_member_id', 'is not', null).execute();
    await tx.updateTable('users').set({ team_member_id: null }).where('event_id', '=', eventId).execute();
    for (const t of EVENT_TABLES) await tx.deleteFrom(t).where('event_id', '=', eventId).execute();
    await tx.deleteFrom('team_members').where('event_id', '=', eventId).execute();
    await tx.deleteFrom('divisions').where('event_id', '=', eventId).execute();
    await tx.updateTable('events').set({ name: s.event.name, date: s.event.date, venue: s.event.venue, hall_seats: s.event.hallSeats }).where('id', '=', eventId).execute();
    await insertSample(tx, eventId, s);
    // Sample team ids are the same every time, so each sign-in links back to the same person.
    for (const l of links) await tx.updateTable('users').set({ team_member_id: l.team_member_id }).where('id', '=', l.id).execute();
  });
}

/** Training mode: fill in sample arrivals, snacks and hampers up to a minute of the event day. */
export async function simulateArrivals(db: Db, eventId: string, uptoMin: number) {
  const ev = await db.selectFrom('events').selectAll().where('id', '=', eventId).executeTakeFirstOrThrow();
  const view = { role: 'founder' as const, eventId, passSecret: 'unused' };
  const guests = (await guestRows(db, eventId).orderBy('g.sort').execute()).map((r) => toGuest(r, view));
  const team = await db.selectFrom('team_members').selectAll().where('event_id', '=', eventId).orderBy('sort').execute();
  const before = new Map(guests.map((g) => [g.id, { ...g }]));
  const people = team.map((t) => ({ id: t.id, callTime: t.call_time, arrivedAt: t.arrived_at?.toISOString() }));
  const arrivedBefore = new Map(people.map((t) => [t.id, t.arrivedAt]));
  demoActivity({ guests, team: people } as unknown as Sample, uptoMin, (m) => istIso(ev.date, m));
  await inTx(db, async (tx) => {
    // Training stock: the sample kits have not "arrived" yet, so count them received.
    await tx.updateTable('hamper_kits').set((eb) => ({ received: eb.fn('GREATEST', ['received', 'ordered']) })).where('event_id', '=', eventId).execute();
    for (const g of guests) {
      const b = before.get(g.id)!;
      if (g.checkedInAt !== b.checkedInAt || g.releaseSignedAt !== b.releaseSignedAt || g.snackServedAt !== b.snackServedAt) {
        await tx.updateTable('guests').set({ checked_in_at: at(g.checkedInAt), release_signed_at: at(g.releaseSignedAt), snack_served_at: at(g.snackServedAt) }).where('id', '=', g.id).execute();
      }
      if (g.seatId && !b.seatId) await tx.insertInto('seat_assignments').values({ event_id: eventId, seat_id: g.seatId, guest_id: g.id, assigned_by: null }).execute();
      if (g.hamper && !b.hamper) await tx.insertInto('hamper_issues').values({ id: randomUUID(), event_id: eventId, guest_id: g.id, kit_key: g.hamper.kit, issued_at: new Date(g.hamper.issuedAt), issued_by: null, voided_at: null, voided_by: null }).execute();
    }
    for (const t of people) if (t.arrivedAt !== arrivedBefore.get(t.id)) await tx.updateTable('team_members').set({ arrived_at: at(t.arrivedAt) }).where('id', '=', t.id).execute();
  });
}
