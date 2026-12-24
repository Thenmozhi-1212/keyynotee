// Guests and passes: the list, adding guests, replies, the waitlist, notes, removal and pass reissue.
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { GROUPS, REPLIES } from '@keynote/shared/constants';
import type { Tx } from '../db';
import { inTx } from '../db/tx';
import { fail, notFound, parse } from '../http/errors';
import { DESK, FOUNDER, GUEST_READERS, PLANNERS } from '../http/roles';
import { activity, audit } from '../lib/log';
import { guestRows, loadGuest, toGuest } from './dto';
import { confirmPassword, idOf, lockEvent, viewOf } from './common';

const GROUP = z.enum(['inf', 'int', 'biz', 'fam']);
const REPLY = z.enum(REPLIES);
const DIET = z.enum(['Veg', 'Non-veg', 'Jain']);
/** Words people type in a spreadsheet, mapped to the group keys. */
const GROUP_ALIASES: Record<string, string> = {
  influencer: 'inf', influencers: 'inf', creator: 'inf', model: 'biz', intern: 'int', interns: 'int', junior: 'int',
  business: 'biz', 'business people': 'biz', friends: 'fam', family: 'fam', 'friends and family': 'fam',
};
const DIET_ALIASES: Record<string, string> = { veg: 'Veg', vegetarian: 'Veg', 'non-veg': 'Non-veg', nonveg: 'Non-veg', 'non veg': 'Non-veg', jain: 'Jain' };

const newGuest = z.object({
  name: z.string().trim().min(1, 'Enter the guest name').max(120),
  group: GROUP,
  role: z.string().trim().max(120).default(''),
  phone: z.string().trim().max(32).default(''),
  handle: z.string().trim().max(120).default(''),
  diet: DIET.default('Veg'),
  reply: REPLY.default('pending'),
  walkIn: z.boolean().default(false),
});

/** Find a live guest and lock the row until the transaction ends, so two desks cannot act on it at once. */
export async function lockGuest(tx: Tx, eventId: string, id: string) {
  const g = await tx.selectFrom('guests').selectAll().where('id', '=', id).where('event_id', '=', eventId).where('deleted_at', 'is', null).forUpdate().executeTakeFirst();
  if (!g) notFound('guest_not_found', 'That guest is not on the list.');
  return g;
}

/** A guest who is no longer confirmed loses their seat and any parking slot (guide B4). */
export async function releaseHoldings(tx: Tx, eventId: string, guestId: string) {
  await tx.deleteFrom('seat_assignments').where('guest_id', '=', guestId).execute();
  await tx.deleteFrom('parking_assignments').where('event_id', '=', eventId).where('owner_kind', '=', 'guest').where('owner_id', '=', guestId).execute();
}

/** The pass code: W2F, the group in capitals and the next three-digit number. Made by the server, never reused. */
async function nextPassCode(tx: Tx, eventId: string, group: string) {
  const prefix = `W2F-${group.toUpperCase()}-`;
  const rows = await tx.selectFrom('guests').select('pass_code').where('event_id', '=', eventId).where('pass_code', 'like', `${prefix}%`).execute();
  const max = rows.reduce((m, r) => Math.max(m, Number(r.pass_code.slice(prefix.length)) || 0), 0);
  return prefix + String(max + 1).padStart(3, '0');
}

export function registerGuests(app: FastifyInstance) {
  const changed = (id?: string) => app.hub.publish({ resource: 'guests', id });

  // GET /guests — the server masks phones for volunteers. Vendors never see the guest list.
  app.get('/guests', { config: { roles: GUEST_READERS } }, async (req) => {
    const rows = await guestRows(app.db, req.actor.eventId).orderBy('g.sort').orderBy('g.created_at').execute();
    const view = viewOf(app, req);
    return rows.map((r) => toGuest(r, view));
  });

  app.get('/guests/:id', { config: { roles: GUEST_READERS } }, async (req) => {
    const row = await guestRows(app.db, req.actor.eventId).where('g.id', '=', idOf(req)).executeTakeFirst();
    if (!row) notFound('guest_not_found', 'That guest is not on the list.');
    return toGuest(row, viewOf(app, req));
  });

  // POST /guests — planners add guests; the desk may add a walk-in, who is confirmed with the note "Walk-in".
  // There are no plus-ones: a walk-in is always a new guest. Desk walk-ins raise an issue for the producer to approve.
  app.post('/guests', { config: { roles: DESK } }, async (req, reply) => {
    const input = parse(newGuest, req.body);
    if (!input.walkIn && !PLANNERS.includes(req.actor.role)) fail(403, 'forbidden', 'Only the producer can add guests. Use Walk-in guest at the desk.');
    const id = randomUUID();
    await inTx(app.db, async (tx) => {
      await lockEvent(tx, req.actor.eventId);
      const passCode = await nextPassCode(tx, req.actor.eventId, input.group);
      const row = {
        id,
        event_id: req.actor.eventId,
        group_key: input.group,
        role: input.role,
        name: input.name,
        phone: input.phone,
        handle: input.handle,
        followers: null,
        score: null,
        reply: input.walkIn ? ('confirmed' as const) : input.reply,
        pass_code: passCode,
        diet: input.diet,
        vehicle_type: null,
        vehicle_number: null,
        release_signed_at: null,
        release_signed_by: null,
        checked_in_at: null,
        checked_in_by: null,
        snack_served_at: null,
        snack_served_by: null,
        notes: input.walkIn ? 'Walk-in' : '',
        deleted_at: null,
        sort: 100_000,
      };
      await tx.insertInto('guests').values(row).execute();
      await audit(tx, req.actor, input.walkIn ? 'guest.walk_in' : 'guest.create', 'guests', id, undefined, row);
      if (input.walkIn) {
        await activity(tx, req.actor, id, 'walk_in');
        if (req.actor.role === 'desk') {
          await tx
            .insertInto('issues')
            .values({ id: randomUUID(), event_id: req.actor.eventId, area: 'Registration', severity: 'Medium', text: `Walk-in added at the desk: ${input.name} (${GROUPS[input.group].short}). Producer to approve.`, owner: 'Event producer', status: 'Open', note: '', created_by: req.actor.userId, resolved_at: null })
            .execute();
          app.hub.publish({ resource: 'issues' });
        }
      }
    });
    changed(id);
    reply.code(201);
    return loadGuest(app.db, viewOf(app, req), id);
  });

  // POST /guests/import — many guests at once (from a spreadsheet saved as CSV). Every row is checked
  // first; if any row is wrong, nothing is saved and the answer lists the rows to fix.
  const importRow = z.object({
    name: z.string().trim().min(1, 'name is empty').max(120),
    group: z.preprocess((v) => GROUP_ALIASES[String(v ?? '').trim().toLowerCase()] ?? v, GROUP),
    role: z.string().trim().max(120).default(''),
    phone: z.string().trim().max(32).default(''),
    handle: z.string().trim().max(120).default(''),
    diet: z.preprocess((v) => DIET_ALIASES[String(v ?? '').trim().toLowerCase()] ?? (v || 'Veg'), DIET),
    reply: z.preprocess((v) => String(v ?? '').trim().toLowerCase() || 'pending', REPLY),
  });
  app.post('/guests/import', { config: { roles: PLANNERS } }, async (req, reply) => {
    const { rows, dryRun } = parse(z.object({ rows: z.array(z.record(z.string(), z.unknown())).min(1, 'The file has no guests').max(1000), dryRun: z.boolean().default(false) }), req.body);
    const ok: z.infer<typeof importRow>[] = [];
    const problems: { row: number; message: string }[] = [];
    const existing = new Set((await app.db.selectFrom('guests').select('phone').where('event_id', '=', req.actor.eventId).where('deleted_at', 'is', null).execute()).map((g) => g.phone.replace(/\D/g, '')).filter(Boolean));
    rows.forEach((raw, i) => {
      const r = importRow.safeParse(raw);
      if (!r.success) return problems.push({ row: i + 2, message: `${r.error.issues[0].path.join('.') || 'row'}: ${r.error.issues[0].message}` });
      const digits = r.data.phone.replace(/\D/g, '');
      if (digits && existing.has(digits)) return problems.push({ row: i + 2, message: `${r.data.name}: this phone number is already on the guest list` });
      if (digits) existing.add(digits);
      ok.push(r.data);
    });
    if (problems.length || dryRun) return { created: 0, ready: ok.length, problems };
    await inTx(app.db, async (tx) => {
      await lockEvent(tx, req.actor.eventId);
      for (const g of ok) {
        const id = randomUUID();
        await tx
          .insertInto('guests')
          .values({ id, event_id: req.actor.eventId, group_key: g.group, role: g.role, name: g.name, phone: g.phone, handle: g.handle, followers: null, score: null, reply: g.reply, pass_code: await nextPassCode(tx, req.actor.eventId, g.group), diet: g.diet, vehicle_type: null, vehicle_number: null, release_signed_at: null, release_signed_by: null, checked_in_at: null, checked_in_by: null, snack_served_at: null, snack_served_by: null, notes: '', deleted_at: null, sort: 100_000 })
          .execute();
      }
      await audit(tx, req.actor, 'guest.import', 'guests', null, undefined, { rows: ok.length });
    });
    changed();
    reply.code(201);
    return { created: ok.length, ready: ok.length, problems };
  });

  // PATCH /guests/{id} — notes and vehicle.
  const patchBody = z.object({
    notes: z.string().max(2000).optional(),
    vehicle: z.object({ type: z.enum(['4W', '2W']), number: z.string().trim().max(32).optional() }).nullable().optional(),
  });
  app.patch('/guests/:id', { config: { roles: DESK } }, async (req) => {
    const id = idOf(req);
    const p = parse(patchBody, req.body);
    await inTx(app.db, async (tx) => {
      const before = await lockGuest(tx, req.actor.eventId, id);
      const set: { notes?: string; vehicle_type?: '4W' | '2W' | null; vehicle_number?: string | null } = {};
      if (p.notes !== undefined) set.notes = p.notes;
      if (p.vehicle !== undefined) {
        set.vehicle_type = p.vehicle?.type ?? null;
        set.vehicle_number = p.vehicle?.number || null;
      }
      if (!Object.keys(set).length) return;
      await tx.updateTable('guests').set((eb) => ({ ...set, row_version: eb('row_version', '+', 1) })).where('id', '=', id).execute();
      await audit(tx, req.actor, 'guest.update', 'guests', id, { notes: before.notes, vehicle_type: before.vehicle_type, vehicle_number: before.vehicle_number }, set);
    });
    changed(id);
    return loadGuest(app.db, viewOf(app, req), id);
  });

  // POST /guests/{id}/reply — moving away from Confirmed removes the seat and any parking slot.
  app.post('/guests/:id/reply', { config: { roles: PLANNERS } }, async (req) => {
    const id = idOf(req);
    const { reply } = parse(z.object({ reply: REPLY }), req.body);
    await inTx(app.db, async (tx) => {
      const g = await lockGuest(tx, req.actor.eventId, id);
      if (g.reply === reply) return;
      await tx.updateTable('guests').set((eb) => ({ reply, row_version: eb('row_version', '+', 1) })).where('id', '=', id).execute();
      if (reply !== 'confirmed') await releaseHoldings(tx, req.actor.eventId, id);
      await audit(tx, req.actor, 'guest.reply', 'guests', id, { reply: g.reply }, { reply });
    });
    changed(id);
    app.hub.publish({ resource: 'parking' });
    return loadGuest(app.db, viewOf(app, req), id);
  });

  // POST /guests/{id}/confirm — the waitlist "Confirm" button. A full group needs the producer's override.
  app.post('/guests/:id/confirm', { config: { roles: PLANNERS } }, async (req) => {
    const id = idOf(req);
    const { override } = parse(z.object({ override: z.boolean().default(false) }), req.body);
    await inTx(app.db, async (tx) => {
      await lockEvent(tx, req.actor.eventId);
      const g = await lockGuest(tx, req.actor.eventId, id);
      if (g.reply === 'confirmed') return;
      const { n } = await tx
        .selectFrom('guests')
        .select((eb) => eb.fn.countAll<number>().as('n'))
        .where('event_id', '=', req.actor.eventId)
        .where('group_key', '=', g.group_key)
        .where('reply', '=', 'confirmed')
        .where('deleted_at', 'is', null)
        .executeTakeFirstOrThrow();
      const target = GROUPS[g.group_key].target;
      if (Number(n) >= target && !override) fail(409, 'group_full', `${GROUPS[g.group_key].label} is already at its target of ${target}.`, { target, confirmed: Number(n) });
      await tx.updateTable('guests').set((eb) => ({ reply: 'confirmed', row_version: eb('row_version', '+', 1) })).where('id', '=', id).execute();
      await audit(tx, req.actor, override ? 'guest.confirm_override' : 'guest.confirm', 'guests', id, { reply: g.reply }, { reply: 'confirmed' });
    });
    changed(id);
    return loadGuest(app.db, viewOf(app, req), id);
  });

  // DELETE /guests/{id} — founder only, asks for the password again. Never a hard delete.
  app.delete('/guests/:id', { config: { roles: FOUNDER } }, async (req) => {
    const id = idOf(req);
    const { password } = parse(z.object({ password: z.string().optional() }), req.body);
    await confirmPassword(app, req, password);
    await inTx(app.db, async (tx) => {
      const g = await lockGuest(tx, req.actor.eventId, id);
      await tx.updateTable('guests').set({ deleted_at: new Date() }).where('id', '=', id).execute();
      await releaseHoldings(tx, req.actor.eventId, id);
      await audit(tx, req.actor, 'guest.delete', 'guests', id, g, undefined);
    });
    changed(id);
    return { id };
  });

  // POST /guests/{id}/erase — a guest asked to be removed: name and phone are replaced, the seat is freed,
  // and the counts stay correct (guide B8).
  app.post('/guests/:id/erase', { config: { roles: PLANNERS } }, async (req) => {
    const id = idOf(req);
    await inTx(app.db, async (tx) => {
      await lockGuest(tx, req.actor.eventId, id);
      await tx.updateTable('guests').set({ name: 'Removed guest', phone: '', handle: '', notes: '', vehicle_number: null, do_not_contact: true }).where('id', '=', id).execute();
      await releaseHoldings(tx, req.actor.eventId, id);
      await audit(tx, req.actor, 'guest.erase', 'guests', id, undefined, undefined);
    });
    changed(id);
    return loadGuest(app.db, viewOf(app, req), id);
  });

  // POST /guests/{id}/pass/reissue — a lost or shared pass: the version goes up and the old QR stops working.
  app.post('/guests/:id/pass/reissue', { config: { roles: PLANNERS } }, async (req) => {
    const id = idOf(req);
    await inTx(app.db, async (tx) => {
      const g = await lockGuest(tx, req.actor.eventId, id);
      await tx.updateTable('guests').set({ pass_version: g.pass_version + 1 }).where('id', '=', id).execute();
      await audit(tx, req.actor, 'guest.pass_reissue', 'guests', id, { pass_version: g.pass_version }, { pass_version: g.pass_version + 1 });
    });
    changed(id);
    return loadGuest(app.db, viewOf(app, req), id);
  });

  // GET /guests/{id}/pass — what the pass page draws: code, signed token, seat.
  app.get('/guests/:id/pass', { config: { roles: DESK } }, async (req) => {
    const g = await loadGuest(app.db, viewOf(app, req), idOf(req)).catch(() => notFound('guest_not_found', 'That guest is not on the list.'));
    if (g.reply !== 'confirmed') fail(409, 'not_confirmed', 'A pass can be opened only for a confirmed guest.');
    return { passCode: g.passCode, token: g.passToken, seatId: g.seatId ?? null, name: g.name, group: g.group };
  });
}
