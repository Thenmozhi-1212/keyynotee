// The event-day desk: scan, check-in, recording release, snacks and hampers (guide B4).
// The screen may hide a button, but these rules run here, inside one transaction each, on a locked row.
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { kitOf, guestZone, needsReleaseForHamper, firstFreeSeat } from '@keynote/shared/rules';
import { fmtTime } from '@keynote/shared/dates';
import { GROUPS } from '@keynote/shared/constants';
import type { Tx } from '../db';
import type { Actor } from '../http/context';
import { inTx } from '../db/tx';
import { ApiError, fail, notFound, parse } from '../http/errors';
import { DESK } from '../http/roles';
import { activity, audit } from '../lib/log';
import { readPassToken } from '../lib/passToken';
import { loadGuest, guestRows, toGuest } from './dto';
import { idOf, lockEvent, viewOf } from './common';
import { lockGuest } from './guests';

/** Seats already held in this event. Call inside lockEvent so the answer cannot change underneath. */
export async function takenSeats(tx: Tx, eventId: string) {
  const rows = await tx.selectFrom('seat_assignments').select('seat_id').where('event_id', '=', eventId).execute();
  return new Set(rows.map((r) => r.seat_id));
}

/** The guest's seat, picking the first free one in their zone (else a buffer seat) if they have none. */
export async function ensureSeat(tx: Tx, actor: Actor, guest: { id: string; name: string; role: string; group_key: 'inf' | 'int' | 'biz' | 'fam' }) {
  const held = await tx.selectFrom('seat_assignments').select('seat_id').where('guest_id', '=', guest.id).executeTakeFirst();
  if (held) return { seatId: held.seat_id, buffer: false, isNew: false };
  await lockEvent(tx, actor.eventId);
  const seat = firstFreeSeat(guestZone({ role: guest.role, group: guest.group_key }), await takenSeats(tx, actor.eventId));
  if (!seat) return null;
  await tx.insertInto('seat_assignments').values({ event_id: actor.eventId, seat_id: seat.id, guest_id: guest.id, assigned_by: actor.userId }).execute();
  await activity(tx, actor, guest.id, 'seat', `Seat ${seat.id}`);
  await audit(tx, actor, 'seat.assign', 'seat_assignments', seat.id, undefined, { guest_id: guest.id, seat_id: seat.id });
  return { seatId: seat.id, buffer: seat.zone === 'buf', isNew: true };
}

/** Check-in, in this order: find, confirmed?, already in?, seat, save (guide B4). */
export async function checkInGuest(tx: Tx, actor: Actor, id: string) {
  const g = await lockGuest(tx, actor.eventId, id);
  if (g.reply !== 'confirmed') fail(409, 'not_confirmed', 'Not confirmed. Call the producer.');
  if (g.checked_in_at) {
    fail(409, 'already_checked_in', `Already checked in at ${fmtTime(g.checked_in_at.toISOString())}. Do not scan again.`, { checkedInAt: g.checked_in_at.toISOString() });
  }
  const seat = await ensureSeat(tx, actor, g);
  if (!seat) fail(409, 'no_seat_available', 'No free seat. Call the producer.', { guestName: g.name, group: g.group_key });
  await tx.updateTable('guests').set((eb) => ({ checked_in_at: new Date(), checked_in_by: actor.userId, row_version: eb('row_version', '+', 1) })).where('id', '=', id).execute();
  await activity(tx, actor, id, 'check_in', `Seat ${seat.seatId}`);
  return seat;
}

export function registerDesk(app: FastifyInstance) {
  const changed = (id: string, ...more: string[]) => app.hub.publish({ resource: 'guests', id }, ...more.map((resource) => ({ resource })));
  const done = async (req: Parameters<typeof viewOf>[1], id: string) => loadGuest(app.db, viewOf(app, req), id);

  // GET /scan/{token} — look up a guest from a scanned QR. Returns only what the desk needs.
  app.get('/scan/:token', { config: { roles: DESK, rateLimit: { max: 120, timeWindow: '1 minute', keyGenerator: (req) => req.actor?.userId ?? req.ip } } }, async (req) => {
    const { token } = parse(z.object({ token: z.string().min(1).max(200) }), req.params);
    const t = readPassToken(app.config.passSecret, req.actor.eventId, token);
    if (!t) fail(400, 'invalid_token', 'This QR code is not a Keynote pass. Type the pass code instead.');
    const row = await guestRows(app.db, req.actor.eventId).where('g.pass_code', '=', t.passCode).executeTakeFirst();
    if (!row) notFound('guest_not_found', 'This pass belongs to a guest who is no longer on the list. Call the producer.');
    if (row.pass_version !== t.version) fail(409, 'pass_revoked', 'This pass was replaced by a new one. Ask the guest for their latest pass, or type their name.');
    return toGuest(row, viewOf(app, req));
  });

  // POST /guests/{id}/check-in — if no seat is free, the check-in is refused and an issue is raised for the producer.
  app.post('/guests/:id/check-in', { config: { roles: DESK } }, async (req) => {
    const id = idOf(req);
    const seat = await inTx(app.db, (tx) => checkInGuest(tx, req.actor, id)).catch(async (e) => {
      if (e instanceof ApiError && e.code === 'no_seat_available') {
        const d = e.details as { guestName: string; group: keyof typeof GROUPS };
        await app.db
          .insertInto('issues')
          .values({ id: randomUUID(), event_id: req.actor.eventId, area: 'Seating', severity: 'High', text: `No free seat for ${d.guestName} (${GROUPS[d.group].short}) at check-in, not even in the buffer.`, owner: 'Event producer', status: 'Open', note: '', created_by: req.actor.userId, resolved_at: null })
          .execute();
        app.hub.publish({ resource: 'issues' });
        e.details = undefined; // the guest's name stays out of the error sent to the screen
      }
      throw e;
    });
    changed(id, 'activity');
    return { guest: await done(req, id), seatId: seat.seatId, buffer: seat.buffer };
  });

  // DELETE /guests/{id}/check-in — clears the time, keeps the seat, voids nothing else.
  app.delete('/guests/:id/check-in', { config: { roles: DESK } }, async (req) => {
    const id = idOf(req);
    await inTx(app.db, async (tx) => {
      const g = await lockGuest(tx, req.actor.eventId, id);
      if (!g.checked_in_at) return;
      await tx.updateTable('guests').set((eb) => ({ checked_in_at: null, checked_in_by: null, row_version: eb('row_version', '+', 1) })).where('id', '=', id).execute();
      await activity(tx, req.actor, id, 'check_in_undone');
      await audit(tx, req.actor, 'guest.check_in_undo', 'guests', id, { checked_in_at: g.checked_in_at }, { checked_in_at: null });
    });
    changed(id, 'activity');
    return done(req, id);
  });

  // POST /guests/{id}/release — recording release signed (or un-signed). A missing release only warns at entry.
  app.post('/guests/:id/release', { config: { roles: DESK } }, async (req) => {
    const id = idOf(req);
    const { signed } = parse(z.object({ signed: z.boolean().default(true) }), req.body);
    await inTx(app.db, async (tx) => {
      const g = await lockGuest(tx, req.actor.eventId, id);
      if (!!g.release_signed_at === signed) return;
      await tx
        .updateTable('guests')
        .set((eb) => ({ release_signed_at: signed ? new Date() : null, release_signed_by: signed ? req.actor.userId : null, row_version: eb('row_version', '+', 1) }))
        .where('id', '=', id)
        .execute();
      await activity(tx, req.actor, id, signed ? 'release' : 'release_undone');
      await audit(tx, req.actor, 'guest.release', 'guests', id, { release_signed_at: g.release_signed_at }, { signed });
    });
    changed(id);
    return done(req, id);
  });

  // POST /guests/{id}/snack — only after check-in, only once.
  app.post('/guests/:id/snack', { config: { roles: DESK } }, async (req) => {
    const id = idOf(req);
    await inTx(app.db, async (tx) => {
      const g = await lockGuest(tx, req.actor.eventId, id);
      if (!g.checked_in_at) fail(409, 'not_checked_in', 'Check the guest in first.');
      if (g.snack_served_at) fail(409, 'already_served', `Snack already served at ${fmtTime(g.snack_served_at.toISOString())}.`, { snackServedAt: g.snack_served_at.toISOString() });
      await tx.updateTable('guests').set((eb) => ({ snack_served_at: new Date(), snack_served_by: req.actor.userId, row_version: eb('row_version', '+', 1) })).where('id', '=', id).execute();
      await activity(tx, req.actor, id, 'snack');
    });
    changed(id, 'activity');
    return done(req, id);
  });

  // DELETE /guests/{id}/snack — undo is allowed and logged.
  app.delete('/guests/:id/snack', { config: { roles: DESK } }, async (req) => {
    const id = idOf(req);
    await inTx(app.db, async (tx) => {
      const g = await lockGuest(tx, req.actor.eventId, id);
      if (!g.snack_served_at) return;
      await tx.updateTable('guests').set((eb) => ({ snack_served_at: null, snack_served_by: null, row_version: eb('row_version', '+', 1) })).where('id', '=', id).execute();
      await activity(tx, req.actor, id, 'snack_undone');
      await audit(tx, req.actor, 'guest.snack_undo', 'guests', id, { snack_served_at: g.snack_served_at }, { snack_served_at: null });
    });
    changed(id, 'activity');
    return done(req, id);
  });

  // POST /guests/{id}/hamper — checked in, one active hamper, a release for influencers and models,
  // and the kit for the guest's group must be in stock.
  app.post('/guests/:id/hamper', { config: { roles: DESK } }, async (req) => {
    const id = idOf(req);
    await inTx(app.db, async (tx) => {
      const g = await lockGuest(tx, req.actor.eventId, id);
      if (!g.checked_in_at) fail(409, 'not_checked_in', 'Check the guest in first.');
      const active = await tx
        .selectFrom('hamper_issues as hi')
        .leftJoin('users as u', 'u.id', 'hi.issued_by')
        .select(['hi.issued_at', 'u.name'])
        .where('hi.active_guest_id', '=', id)
        .executeTakeFirst();
      if (active) fail(409, 'already_issued', `Already issued at ${fmtTime(active.issued_at.toISOString())} by ${active.name ?? 'someone'}.`, { issuedAt: active.issued_at.toISOString() });
      const who = { role: g.role, group: g.group_key };
      if (needsReleaseForHamper(who) && !g.release_signed_at) fail(409, 'release_missing', 'Influencers and models sign the recording release before their hamper. Mark the release signed first.');
      const kit = kitOf(who);
      const k = await tx.selectFrom('hamper_kits').select(['received', 'label']).where('event_id', '=', req.actor.eventId).where('kit_key', '=', kit).forUpdate().executeTakeFirst();
      if (!k) notFound('kit_not_found', 'That hamper kit is not set up.');
      const { n } = await tx
        .selectFrom('hamper_issues')
        .select((eb) => eb.fn.countAll<number>().as('n'))
        .where('event_id', '=', req.actor.eventId)
        .where('kit_key', '=', kit)
        .where('voided_at', 'is', null)
        .executeTakeFirstOrThrow();
      if (k.received - Number(n) <= 0) fail(409, 'out_of_stock', `No ${k.label.toLowerCase()} in stock. Update the received count on the Hampers page, or call the producer.`);
      await tx.insertInto('hamper_issues').values({ id: randomUUID(), event_id: req.actor.eventId, guest_id: id, kit_key: kit, issued_at: new Date(), issued_by: req.actor.userId, voided_at: null, voided_by: null }).execute();
      await activity(tx, req.actor, id, 'hamper', kit);
    });
    changed(id, 'hampers', 'activity');
    return done(req, id);
  });

  // DELETE /guests/{id}/hamper — void: one kit goes back to stock, the old record is kept as voided.
  app.delete('/guests/:id/hamper', { config: { roles: DESK } }, async (req) => {
    const id = idOf(req);
    await inTx(app.db, async (tx) => {
      await lockGuest(tx, req.actor.eventId, id);
      const r = await tx.updateTable('hamper_issues').set({ voided_at: new Date(), voided_by: req.actor.userId }).where('active_guest_id', '=', id).executeTakeFirst();
      if (!Number(r.numUpdatedRows)) return;
      await activity(tx, req.actor, id, 'hamper_voided');
      await audit(tx, req.actor, 'hamper.void', 'hamper_issues', id, undefined, undefined);
    });
    changed(id, 'hampers', 'activity');
    return done(req, id);
  });

  // GET /activity — the live feed for the desk: the latest events, newest first.
  app.get('/activity', { config: { roles: DESK } }, async (req) => {
    const rows = await app.db
      .selectFrom('activity_log as a')
      .leftJoin('guests as g', 'g.id', 'a.guest_id')
      .leftJoin('users as u', 'u.id', 'a.by_user')
      .select(['a.id', 'a.kind', 'a.at', 'a.note', 'a.guest_id', 'g.name as guestName', 'u.name as byName'])
      .where('a.event_id', '=', req.actor.eventId)
      .orderBy('a.id', 'desc')
      .limit(50)
      .execute();
    return rows.map((r) => ({ id: r.id, kind: r.kind, at: r.at.toISOString(), note: r.note, guestId: r.guest_id, guestName: r.guestName, by: r.byName }));
  });
}
