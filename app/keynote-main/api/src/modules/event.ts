// The event, its divisions and the run of show.
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { z } from 'zod';
import { dayDiff } from '@keynote/shared/dates';
import { inTx } from '../db/tx';
import { notFound, parse } from '../http/errors';
import { ALL, FOUNDER, PLANNERS } from '../http/roles';
import { audit } from '../lib/log';
import { toDivision, toEvent, toShowItem } from './dto';
import { confirmPassword, idOf } from './common';

const YMD = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date');

export function registerEvent(app: FastifyInstance) {
  const getEvent = (id: string) => app.db.selectFrom('events').selectAll().where('id', '=', id).executeTakeFirstOrThrow();

  app.get('/event', { config: { roles: ALL } }, async (req) => toEvent(await getEvent(req.actor.eventId)));

  // PATCH /event — founder only. Due dates are counted back from the event date and computed when
  // read, so moving the date moves every due date. The run of show moves with it.
  // Changing the date asks for the password again.
  const patch = z.object({
    name: z.string().trim().min(1).max(200).optional(),
    venue: z.string().trim().min(1).max(200).optional(),
    date: YMD.optional(),
    password: z.string().optional(),
  });
  app.patch('/event', { config: { roles: FOUNDER } }, async (req) => {
    const p = parse(patch, req.body);
    const before = await getEvent(req.actor.eventId);
    const moveDays = p.date && p.date !== before.date ? dayDiff(p.date, before.date) : 0;
    if (moveDays) await confirmPassword(app, req, p.password);
    await inTx(app.db, async (tx) => {
      const set: { name?: string; venue?: string; date?: string } = {};
      if (p.name !== undefined) set.name = p.name;
      if (p.venue !== undefined) set.venue = p.venue;
      if (moveDays) set.date = p.date;
      if (!Object.keys(set).length) return;
      await tx.updateTable('events').set((eb) => ({ ...set, row_version: eb('row_version', '+', 1) })).where('id', '=', req.actor.eventId).execute();
      if (moveDays) {
        await tx
          .updateTable('run_of_show_items')
          .set({ start_at: sql<Date>`start_at + INTERVAL ${moveDays} DAY` })
          .where('event_id', '=', req.actor.eventId)
          .execute();
      }
      await audit(tx, req.actor, 'event.update', 'events', req.actor.eventId, { name: before.name, venue: before.venue, date: before.date }, set);
    });
    app.hub.publish({ resource: 'event' }, { resource: 'runOfShow' });
    return toEvent(await getEvent(req.actor.eventId));
  });

  app.get('/divisions', { config: { roles: ALL } }, async (req) => {
    const rows = await app.db.selectFrom('divisions').selectAll().where('event_id', '=', req.actor.eventId).orderBy('sort').execute();
    return rows.map(toDivision);
  });

  // GET /run-of-show — ordered by start time.
  app.get('/run-of-show', { config: { roles: ALL } }, async (req) => {
    const rows = await app.db.selectFrom('run_of_show_items').selectAll().where('event_id', '=', req.actor.eventId).orderBy('start_at').execute();
    return rows.map(toShowItem);
  });

  // POST /run-of-show/{id}/late — "Running late": this segment overruns, and every later start shifts by the same minutes.
  app.post('/run-of-show/:id/late', { config: { roles: PLANNERS } }, async (req) => {
    const id = idOf(req);
    const { minutes } = parse(z.object({ minutes: z.number().int().min(1).max(120) }), req.body);
    await inTx(app.db, async (tx) => {
      const item = await tx.selectFrom('run_of_show_items').selectAll().where('id', '=', id).where('event_id', '=', req.actor.eventId).forUpdate().executeTakeFirst();
      if (!item) notFound('not_found', 'That row no longer exists.');
      await tx.updateTable('run_of_show_items').set({ minutes: item.minutes + minutes }).where('id', '=', id).execute();
      await tx
        .updateTable('run_of_show_items')
        .set({ start_at: sql<Date>`start_at + INTERVAL ${minutes} MINUTE` })
        .where('event_id', '=', req.actor.eventId)
        .where('start_at', '>', item.start_at)
        .execute();
      await audit(tx, req.actor, 'show.running_late', 'run_of_show_items', id, { minutes: item.minutes }, { minutes: item.minutes + minutes });
    });
    app.hub.publish({ resource: 'runOfShow' });
    return { ok: true };
  });

  // GET /audit — founder only; rows are never changed.
  app.get('/audit', { config: { roles: FOUNDER } }, async (req) => {
    const rows = await app.db
      .selectFrom('audit_log as a')
      .leftJoin('users as u', 'u.id', 'a.user_id')
      .select(['a.id', 'a.at', 'a.action', 'a.table_name', 'a.record_id', 'a.before_json', 'a.after_json', 'a.ip', 'u.name as userName'])
      .where('a.event_id', '=', req.actor.eventId)
      .orderBy('a.id', 'desc')
      .limit(200)
      .execute();
    return rows.map((r) => ({ id: r.id, at: r.at.toISOString(), action: r.action, table: r.table_name, recordId: r.record_id, before: r.before_json, after: r.after_json, ip: r.ip, user: r.userName }));
  });
}
