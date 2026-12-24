// The seat map: 120 seats in zones. One guest per seat and one seat per guest (unique in the database too).
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { guestZone, seatAllowedFor } from '@keynote/shared/rules';
import { SEATS, SEAT_BY_ID } from '@keynote/shared/seating';
import { inTx } from '../db/tx';
import { fail, parse } from '../http/errors';
import { DESK, PLANNERS } from '../http/roles';
import { activity, audit } from '../lib/log';
import { loadGuest } from './dto';
import { idOf, lockEvent, viewOf } from './common';
import { lockGuest } from './guests';
import { ensureSeat, takenSeats } from './desk';

export function registerSeats(app: FastifyInstance) {
  const changed = (id?: string) => app.hub.publish({ resource: 'guests', id });

  app.get('/seats', { config: { roles: DESK } }, async (req) => {
    const rows = await app.db
      .selectFrom('seats as s')
      .leftJoin('seat_assignments as sa', (j) => j.onRef('sa.event_id', '=', 's.event_id').onRef('sa.seat_id', '=', 's.id'))
      .select(['s.id', 's.row_letter', 's.col', 's.zone', 'sa.guest_id'])
      .where('s.event_id', '=', req.actor.eventId)
      .orderBy('s.row_letter')
      .orderBy('s.col')
      .execute();
    return rows.map((r) => ({ id: r.id, row: r.row_letter, col: r.col, zone: r.zone, guestId: r.guest_id ?? null }));
  });

  // POST /seats/{id}/assign — put a guest in a chosen seat (moving them if they had one).
  app.post('/seats/:id/assign', { config: { roles: DESK } }, async (req) => {
    const seatId = idOf(req);
    const { guestId } = parse(z.object({ guestId: z.string().min(1) }), req.body);
    const seat = SEAT_BY_ID[seatId];
    if (!seat) fail(404, 'seat_not_found', 'That seat does not exist.');
    await inTx(app.db, async (tx) => {
      await lockEvent(tx, req.actor.eventId);
      const g = await lockGuest(tx, req.actor.eventId, guestId);
      if (g.reply !== 'confirmed') fail(409, 'not_confirmed', 'Only confirmed guests can be seated.');
      if (!seatAllowedFor({ role: g.role, group: g.group_key }, seat)) fail(409, 'wrong_zone', "Pick a highlighted seat in the guest's block.");
      const holder = await tx.selectFrom('seat_assignments').select('guest_id').where('event_id', '=', req.actor.eventId).where('seat_id', '=', seatId).executeTakeFirst();
      if (holder && holder.guest_id !== guestId) fail(409, 'seat_taken', `Seat ${seatId} is taken.`);
      if (holder) return;
      const current = await tx.selectFrom('seat_assignments').select('seat_id').where('guest_id', '=', guestId).executeTakeFirst();
      if (current && g.checked_in_at && !PLANNERS.includes(req.actor.role)) fail(403, 'forbidden', 'A checked-in guest can be moved only by the producer.');
      await tx.deleteFrom('seat_assignments').where('guest_id', '=', guestId).execute();
      await tx.insertInto('seat_assignments').values({ event_id: req.actor.eventId, seat_id: seatId, guest_id: guestId, assigned_by: req.actor.userId }).execute();
      await activity(tx, req.actor, guestId, 'seat', `Seat ${seatId}`);
      await audit(tx, req.actor, 'seat.assign', 'seat_assignments', seatId, { seat_id: current?.seat_id ?? null }, { seat_id: seatId, guest_id: guestId });
    });
    changed(guestId);
    return loadGuest(app.db, viewOf(app, req), guestId);
  });

  // POST /guests/{id}/allot-seat — the desk's "Allot seat": first free seat in the zone, else a buffer seat.
  app.post('/guests/:id/allot-seat', { config: { roles: DESK } }, async (req) => {
    const id = idOf(req);
    const res = await inTx(app.db, async (tx) => {
      const g = await lockGuest(tx, req.actor.eventId, id);
      if (g.reply !== 'confirmed') fail(409, 'not_confirmed', 'Only confirmed guests can be seated.');
      const s = await ensureSeat(tx, req.actor, g);
      if (!s) fail(409, 'no_seat_available', 'No free seat. Call the producer.');
      return s;
    });
    changed(id);
    return { guest: await loadGuest(app.db, viewOf(app, req), id), seatId: res.seatId, buffer: res.buffer };
  });

  // DELETE /guests/{id}/seat — free the guest's seat. A checked-in guest is moved only by the producer.
  app.delete('/guests/:id/seat', { config: { roles: DESK } }, async (req) => {
    const id = idOf(req);
    await inTx(app.db, async (tx) => {
      const g = await lockGuest(tx, req.actor.eventId, id);
      if (g.checked_in_at && !PLANNERS.includes(req.actor.role)) fail(403, 'forbidden', 'A checked-in guest can be moved only by the producer.');
      const cur = await tx.selectFrom('seat_assignments').select('seat_id').where('guest_id', '=', id).executeTakeFirst();
      if (!cur) return;
      await tx.deleteFrom('seat_assignments').where('guest_id', '=', id).execute();
      await activity(tx, req.actor, id, 'seat_removed', `Seat ${cur.seat_id}`);
      await audit(tx, req.actor, 'seat.remove', 'seat_assignments', cur.seat_id, { guest_id: id }, undefined);
    });
    changed(id);
    return loadGuest(app.db, viewOf(app, req), id);
  });

  // POST /seats/auto — fill each zone in order with confirmed guests who have no seat yet.
  // Seats already given stay where they are. Never auto-seats into crew or buffer seats.
  app.post('/seats/auto', { config: { roles: PLANNERS } }, async (req) => {
    const placed = await inTx(app.db, async (tx) => {
      await lockEvent(tx, req.actor.eventId);
      const taken = await takenSeats(tx, req.actor.eventId);
      const waiting = await tx
        .selectFrom('guests as g')
        .leftJoin('seat_assignments as sa', 'sa.guest_id', 'g.id')
        .select(['g.id', 'g.role', 'g.group_key'])
        .where('g.event_id', '=', req.actor.eventId)
        .where('g.deleted_at', 'is', null)
        .where('g.reply', '=', 'confirmed')
        .where('sa.seat_id', 'is', null)
        .orderBy('g.sort')
        .execute();
      let n = 0;
      for (const g of waiting) {
        const zone = guestZone({ role: g.role, group: g.group_key });
        const seat = SEATS.find((s) => s.zone === zone && !taken.has(s.id));
        if (!seat) continue;
        taken.add(seat.id);
        await tx.insertInto('seat_assignments').values({ event_id: req.actor.eventId, seat_id: seat.id, guest_id: g.id, assigned_by: req.actor.userId }).execute();
        n++;
      }
      await audit(tx, req.actor, 'seat.auto', 'seat_assignments', null, undefined, { placed: n });
      return n;
    });
    changed();
    return { placed };
  });

  // POST /seats/clear — free every seat of a guest who has not checked in yet.
  app.post('/seats/clear', { config: { roles: PLANNERS } }, async (req) => {
    const cleared = await inTx(app.db, async (tx) => {
      await lockEvent(tx, req.actor.eventId);
      const rows = await tx
        .selectFrom('seat_assignments as sa')
        .innerJoin('guests as g', 'g.id', 'sa.guest_id')
        .select('sa.guest_id')
        .where('sa.event_id', '=', req.actor.eventId)
        .where('g.checked_in_at', 'is', null)
        .execute();
      if (rows.length) await tx.deleteFrom('seat_assignments').where('guest_id', 'in', rows.map((r) => r.guest_id)).execute();
      await audit(tx, req.actor, 'seat.clear', 'seat_assignments', null, undefined, { cleared: rows.length });
      return rows.length;
    });
    changed();
    return { cleared };
  });
}
