// Parking: one vehicle per slot (the two-wheeler bay holds 80) and one slot per person.
// The zones are a working layout until Broadway confirms the real space, so they live in the database.
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { TWO_WHEELER_CAPACITY } from '@keynote/shared/constants';
import type { ParkingAssignment, ParkingZone } from '@keynote/shared/types';
import type { Tx } from '../db';
import type { Actor } from '../http/context';
import { inTx, isDuplicate } from '../db/tx';
import { fail, parse } from '../http/errors';
import { DESK } from '../http/roles';
import { audit } from '../lib/log';

const TWO_WHEELER = '2W';

async function assign(tx: Tx, actor: Actor, a: { slot: string; ownerKind: 'guest' | 'team'; ownerId: string; vehicleNumber?: string | null }) {
  const slot = await tx.selectFrom('parking_slots').select(['code', 'capacity']).where('event_id', '=', actor.eventId).where('code', '=', a.slot).forUpdate().executeTakeFirst();
  if (!slot) fail(404, 'slot_not_found', 'That parking slot does not exist.');
  if (a.ownerKind === 'guest') {
    const g = await tx.selectFrom('guests').select(['reply']).where('id', '=', a.ownerId).where('event_id', '=', actor.eventId).where('deleted_at', 'is', null).executeTakeFirst();
    if (!g) fail(404, 'guest_not_found', 'That guest is not on the list.');
    if (g.reply !== 'confirmed') fail(409, 'not_confirmed', 'Only confirmed guests get a parking slot.');
  } else {
    const t = await tx.selectFrom('team_members').select('id').where('id', '=', a.ownerId).where('event_id', '=', actor.eventId).executeTakeFirst();
    if (!t) fail(404, 'member_not_found', 'That person is not on the team list.');
  }
  const held = await tx.selectFrom('parking_assignments').select('slot_code').where('event_id', '=', actor.eventId).where('owner_kind', '=', a.ownerKind).where('owner_id', '=', a.ownerId).executeTakeFirst();
  if (held) fail(409, 'slot_taken', `That person already holds slot ${held.slot_code}.`);
  if (a.slot === TWO_WHEELER) {
    const { n } = await tx.selectFrom('parking_assignments').select((eb) => eb.fn.countAll<number>().as('n')).where('event_id', '=', actor.eventId).where('slot_code', '=', TWO_WHEELER).executeTakeFirstOrThrow();
    if (Number(n) >= (slot.capacity || TWO_WHEELER_CAPACITY)) fail(409, 'slot_taken', 'The two-wheeler bay is full.');
  }
  const row = { id: randomUUID(), event_id: actor.eventId, slot_code: a.slot, owner_kind: a.ownerKind, owner_id: a.ownerId, vehicle_number: a.vehicleNumber || null, assigned_by: actor.userId };
  try {
    await tx.insertInto('parking_assignments').values(row).execute();
  } catch (e) {
    if (isDuplicate(e)) fail(409, 'slot_taken', 'That slot is taken.');
    throw e;
  }
  await audit(tx, actor, 'parking.assign', 'parking_assignments', a.slot, undefined, row);
}

export function registerParking(app: FastifyInstance) {
  const list = async (eventId: string): Promise<ParkingAssignment[]> =>
    (await app.db.selectFrom('parking_assignments').select(['slot_code', 'owner_kind', 'owner_id', 'vehicle_number']).where('event_id', '=', eventId).orderBy('created_at').execute()).map((r) => ({
      slot: r.slot_code,
      ownerKind: r.owner_kind,
      ownerId: r.owner_id,
      vehicleNumber: r.vehicle_number ?? undefined,
    }));

  app.get('/parking', { config: { roles: DESK } }, async (req) => list(req.actor.eventId));

  app.get('/parking/zones', { config: { roles: DESK } }, async (req): Promise<ParkingZone[]> =>
    (await app.db.selectFrom('parking_zones').selectAll().where('event_id', '=', req.actor.eventId).orderBy('sort').execute()).map((z) => ({ id: z.id, label: z.label, count: z.slot_count, prefix: z.prefix, vip: !!z.is_vip })),
  );

  const body = z.object({ slot: z.string().min(1).max(8), ownerKind: z.enum(['guest', 'team']), ownerId: z.string().min(1), vehicleNumber: z.string().trim().max(32).optional() });
  app.post('/parking/assign', { config: { roles: DESK } }, async (req) => {
    const a = parse(body, req.body);
    await inTx(app.db, (tx) => assign(tx, req.actor, a));
    app.hub.publish({ resource: 'parking' });
    return list(req.actor.eventId);
  });

  // "Assign next free": the first free guest car slot for a confirmed guest with a car.
  app.post('/parking/assign-next', { config: { roles: DESK } }, async (req) => {
    const { guestId } = parse(z.object({ guestId: z.string().min(1) }), req.body);
    await inTx(app.db, async (tx) => {
      const g = await tx.selectFrom('guests').select(['vehicle_number']).where('id', '=', guestId).where('event_id', '=', req.actor.eventId).executeTakeFirst();
      const free = await tx
        .selectFrom('parking_slots as s')
        .leftJoin('parking_assignments as p', (j) => j.onRef('p.event_id', '=', 's.event_id').onRef('p.slot_code', '=', 's.code'))
        .select('s.code')
        .where('s.event_id', '=', req.actor.eventId)
        .where('s.zone_id', '=', 'A')
        .where('s.is_reserved', '=', 0)
        .where('p.id', 'is', null)
        .orderBy('s.code')
        .executeTakeFirst();
      if (!free) fail(409, 'parking_full', 'No free car slot.');
      await assign(tx, req.actor, { slot: free.code, ownerKind: 'guest', ownerId: guestId, vehicleNumber: g?.vehicle_number });
    });
    app.hub.publish({ resource: 'parking' });
    return list(req.actor.eventId);
  });

  // DELETE /parking/{slot}?ownerKind=&ownerId= — free a slot (the bay needs to know whose bike).
  app.delete('/parking/:slot', { config: { roles: DESK } }, async (req) => {
    const { slot } = parse(z.object({ slot: z.string().min(1).max(8) }), req.params);
    const q = parse(z.object({ ownerKind: z.enum(['guest', 'team']), ownerId: z.string().min(1) }), req.query);
    await inTx(app.db, async (tx) => {
      const r = await tx.deleteFrom('parking_assignments').where('event_id', '=', req.actor.eventId).where('slot_code', '=', slot).where('owner_kind', '=', q.ownerKind).where('owner_id', '=', q.ownerId).executeTakeFirst();
      if (Number(r.numDeletedRows)) await audit(tx, req.actor, 'parking.free', 'parking_assignments', slot, q, undefined);
    });
    app.hub.publish({ resource: 'parking' });
    return list(req.actor.eventId);
  });
}
