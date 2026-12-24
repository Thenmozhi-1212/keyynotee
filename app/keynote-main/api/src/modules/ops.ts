// Health, the live-update stream, offline sync, exports, alerts and the training-mode tools.
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { z } from 'zod';
import { GROUPS } from '@keynote/shared/constants';
import { dayDiff, istParts } from '@keynote/shared/dates';
import { dueDate, guestStats, isOverdue, kitIsShort } from '@keynote/shared/rules';
import { SEATS } from '@keynote/shared/seating';
import { parse } from '../http/errors';
import { ALL, DESK, FOUNDER, PLANNERS } from '../http/roles';
import { CSRF_HEADER } from '../http/auth';
import { IDEMPOTENCY_HEADER } from '../http/idempotency';
import { inTx } from '../db/tx';
import { audit } from '../lib/log';
import { guestRows, toGuest, toKit, toTask, toShowItem } from './dto';
import { confirmPassword, viewOf } from './common';
import { resetEventData, simulateArrivals } from '../db/seed';

/** Event-day actions the offline queue may replay (guide B6). */
const SYNCABLE = [
  /^POST \/guests\/[\w-]+\/(check-in|release|snack|hamper|allot-seat)$/,
  /^DELETE \/guests\/[\w-]+\/(check-in|snack|hamper|seat)$/,
  /^POST \/seats\/[\w-]+\/assign$/,
];

const csv = (rows: (string | number | null | undefined)[][]) =>
  rows.map((r) => r.map((v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v))).join(',')).join('\r\n') + '\r\n';

export function registerOps(app: FastifyInstance) {
  // GET /health — "ok" when the database answers.
  app.get('/health', { config: { public: true } }, async (_req, reply) => {
    try {
      await sql`SELECT 1`.execute(app.db);
      return { status: 'ok', database: 'ok' };
    } catch {
      return reply.code(503).send({ status: 'error', database: 'unreachable' });
    }
  });

  // GET /live — Server-Sent Events. Each message is { resource, id? }; the screen refetches that resource.
  app.get('/live', { config: { roles: ALL } }, async (req, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    reply.raw.write(`retry: 3000\n: connected\n\n`);
    app.hub.add(reply.raw);
    req.raw.on('close', () => reply.raw.end());
  });

  // POST /sync — a batch of actions saved on a desk phone while offline, sent in order.
  // Each runs through the normal endpoint with its operationId as the Idempotency-Key, so a
  // repeated id returns the first answer and nothing happens twice.
  const syncBody = z.object({
    operations: z
      .array(z.object({ operationId: z.string().min(8).max(80), method: z.enum(['POST', 'DELETE']), path: z.string().max(200), body: z.unknown().optional() }))
      .max(200),
  });
  app.post('/sync', { config: { roles: DESK } }, async (req) => {
    const { operations } = parse(syncBody, req.body);
    const results = [];
    for (const op of operations) {
      if (!SYNCABLE.some((re) => re.test(`${op.method} ${op.path}`))) {
        results.push({ operationId: op.operationId, ok: false, status: 400, code: 'not_syncable', message: 'This action cannot be saved offline.' });
        continue;
      }
      const res = await app.inject({
        method: op.method,
        url: `/api/v1${op.path}`,
        headers: { cookie: req.headers.cookie ?? '', [CSRF_HEADER]: '1', [IDEMPOTENCY_HEADER]: op.operationId, 'content-type': 'application/json' },
        payload: JSON.stringify(op.body ?? {}),
      });
      const body = res.json() as { code?: string; message?: string };
      const ok = res.statusCode < 300;
      results.push({ operationId: op.operationId, ok, status: res.statusCode, code: ok ? undefined : body.code, message: ok ? undefined : body.message });
    }
    return { results };
  });

  // GET /exports/{name} — server-made files, so everyone prints the same thing. Each export is audited.
  const stamp = () => istParts(new Date());
  const send = (reply: import('fastify').FastifyReply, name: string, body: string) =>
    reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="keynote-${name}-${stamp().ymd}.csv"`)
      .send('﻿Confidential - event use only\r\n' + body);

  app.get('/exports/guests.csv', { config: { roles: PLANNERS } }, async (req, reply) => {
    const view = viewOf(app, req);
    const gs = (await guestRows(app.db, req.actor.eventId).orderBy('g.sort').execute()).map((r) => toGuest(r, view));
    await inTx(app.db, (tx) => audit(tx, req.actor, 'export.guests', 'guests', null, undefined, { rows: gs.length }));
    return send(reply, 'guest-list', csv([['Name', 'Group', 'Role', 'Reply', 'Seat', 'Phone', 'Pass code', 'Diet', 'Release signed', 'Checked in'], ...gs.map((g) => [g.name, GROUPS[g.group].short, g.role, g.reply, g.seatId, g.phone, g.passCode, g.diet, g.releaseSignedAt ? 'Yes' : 'No', g.checkedInAt ?? ''])]));
  });

  app.get('/exports/seating.csv', { config: { roles: PLANNERS } }, async (req, reply) => {
    const view = viewOf(app, req);
    const gs = (await guestRows(app.db, req.actor.eventId).execute()).map((r) => toGuest(r, view));
    const bySeat = new Map(gs.filter((g) => g.seatId).map((g) => [g.seatId!, g]));
    await inTx(app.db, (tx) => audit(tx, req.actor, 'export.seating', 'seat_assignments', null, undefined, { rows: SEATS.length }));
    return send(reply, 'seating-chart', csv([['Seat', 'Zone', 'Guest', 'Group', 'Pass code'], ...SEATS.map((s) => { const g = bySeat.get(s.id); return [s.id, s.zone, g?.name, g ? GROUPS[g.group].short : '', g?.passCode]; })]));
  });

  app.get('/exports/hampers.csv', { config: { roles: PLANNERS } }, async (req, reply) => {
    const rows = await app.db
      .selectFrom('guests as g')
      .leftJoin('hamper_issues as h', (j) => j.onRef('h.guest_id', '=', 'g.id').on('h.voided_at', 'is', null))
      .leftJoin('users as hu', 'hu.id', 'h.issued_by')
      .leftJoin('users as su', 'su.id', 'g.snack_served_by')
      .select(['g.name', 'g.pass_code', 'g.snack_served_at', 'su.name as snackBy', 'h.kit_key', 'h.issued_at', 'hu.name as hamperBy'])
      .where('g.event_id', '=', req.actor.eventId)
      .where('g.deleted_at', 'is', null)
      .where((eb) => eb.or([eb('g.snack_served_at', 'is not', null), eb('h.id', 'is not', null)]))
      .execute();
    await inTx(app.db, (tx) => audit(tx, req.actor, 'export.hampers', 'hamper_issues', null, undefined, { rows: rows.length }));
    return send(reply, 'hampers-and-snacks', csv([['Guest', 'Pass code', 'Snack served', 'Snack by', 'Hamper kit', 'Hamper issued', 'Hamper by'], ...rows.map((r) => [r.name, r.pass_code, r.snack_served_at?.toISOString(), r.snackBy, r.kit_key, r.issued_at?.toISOString(), r.hamperBy])]));
  });

  app.get('/exports/call-sheet.csv', { config: { roles: PLANNERS } }, async (req, reply) => {
    const rows = await app.db
      .selectFrom('team_members as t')
      .innerJoin('divisions as d', (j) => j.onRef('d.event_id', '=', 't.event_id').onRef('d.id', '=', 't.division_id'))
      .select(['d.name as division', 'd.sort', 't.name', 't.role', 't.kind', 't.phone', 't.call_time', 't.is_lead', 't.is_deputy'])
      .where('t.event_id', '=', req.actor.eventId)
      .orderBy('d.sort')
      .orderBy('t.sort')
      .execute();
    await inTx(app.db, (tx) => audit(tx, req.actor, 'export.call_sheet', 'team_members', null, undefined, { rows: rows.length }));
    return send(reply, 'call-sheet', csv([['Division', 'Name', 'Role', 'Type', 'Lead or deputy', 'Phone', 'Call time'], ...rows.map((r) => [r.division, r.name, r.role, r.kind, r.is_lead ? 'Lead' : r.is_deputy ? 'Deputy' : '', r.phone, r.call_time])]));
  });

  // GET /alerts — checked when read; each has a key so the same alert never shows twice, and it
  // clears itself when the cause is fixed (guide B9).
  app.get('/alerts', { config: { roles: DESK } }, async (req) => {
    const role = req.actor.role;
    const now = new Date();
    const today = istParts(now).ymd;
    const ev = await app.db.selectFrom('events').selectAll().where('id', '=', req.actor.eventId).executeTakeFirstOrThrow();
    const out: { key: string; level: 'bad' | 'warn'; text: string }[] = [];
    const planner = role === 'founder' || role === 'producer';
    const view = viewOf(app, req);
    const guests = (await guestRows(app.db, req.actor.eventId).execute()).map((r) => toGuest(r, view));
    if (planner) {
      const tasks = (await app.db.selectFrom('tasks').selectAll().where('event_id', '=', req.actor.eventId).execute());
      for (const t of tasks.map(toTask)) {
        if (isOverdue(ev.date, t, today)) out.push({ key: `task-overdue-${t.id}`, level: 'bad', text: `Overdue: ${t.title} (was due ${dueDate(ev.date, t)})` });
      }
      for (const t of tasks) {
        if (t.status === 'Blocked' && t.blocked_at && now.getTime() - t.blocked_at.getTime() > 86_400_000) out.push({ key: `task-blocked-${t.id}`, level: 'bad', text: `Blocked for over a day: ${t.title}` });
      }
      const st = guestStats(guests);
      const free = SEATS.filter((s) => s.zone !== 'crew').length - guests.filter((g) => g.seatId).length;
      if (free < 5 && st.confirmed > st.seated) out.push({ key: 'seats-tight', level: 'warn', text: `Only ${free} free seats left and ${st.confirmed - st.seated} confirmed guests have no seat.` });
      const daysLeft = dayDiff(ev.date, today);
      if (daysLeft >= 0 && daysLeft <= 3 && st.stillToReply) out.push({ key: 'replies-pending', level: 'warn', text: `${st.stillToReply} guests have still not replied.` });
      if (today === ev.date) {
        const show = (await app.db.selectFrom('run_of_show_items').selectAll().where('event_id', '=', req.actor.eventId).execute()).map((r) => ({ r, item: toShowItem(r) }));
        const late = show.filter(({ r }) => r.start_at.getTime() + r.minutes * 60_000 < now.getTime() && r.start_at.getTime() + r.minutes * 60_000 > now.getTime() - 5 * 60_000);
        late.forEach(({ item }) => out.push({ key: `show-${item.id}`, level: 'warn', text: `${item.segment} should have ended at ${item.start} + ${item.minutes} min.` }));
        const high = await app.db.selectFrom('issues').selectAll().where('event_id', '=', req.actor.eventId).where('status', '!=', 'Resolved').where('severity', 'in', ['High', 'Critical']).where('created_at', '<', new Date(now.getTime() - 30 * 60_000)).execute();
        high.forEach((i) => out.push({ key: `issue-${i.id}`, level: 'bad', text: `Open for over 30 minutes: ${i.text}` }));
      }
    }
    const kits = (await app.db.selectFrom('hamper_kits').selectAll().where('event_id', '=', req.actor.eventId).execute()).map(toKit);
    kits.filter((k) => kitIsShort(k, guests)).forEach((k) => out.push({ key: `hamper-short-${k.key}`, level: 'warn', text: `${k.label}: not enough in stock for the confirmed guests.` }));
    if (role === 'desk' || planner) {
      const zones = await app.db
        .selectFrom('parking_slots as s')
        .leftJoin('parking_assignments as p', (j) => j.onRef('p.event_id', '=', 's.event_id').onRef('p.slot_code', '=', 's.code'))
        .select(['s.zone_id', (eb) => eb.fn.count('s.code').as('slots'), (eb) => eb.fn.count('p.id').as('used')])
        .where('s.event_id', '=', req.actor.eventId)
        .where('s.zone_id', 'is not', null)
        .groupBy('s.zone_id')
        .execute();
      zones.filter((z) => Number(z.used) >= Number(z.slots)).forEach((z) => out.push({ key: `parking-full-${z.zone_id}`, level: 'warn', text: `Parking zone ${z.zone_id} is full.` }));
    }
    return out;
  });

  /* ---------- training mode only (local and staging, never the real event) ---------- */

  if (!app.config.training) return;

  // Fill in sample arrivals, snacks and hampers up to a given minute of the event day.
  app.post('/training/simulate', { config: { roles: PLANNERS } }, async (req) => {
    const { uptoMin } = parse(z.object({ uptoMin: z.number().int().min(0).max(24 * 60) }), req.body);
    await simulateArrivals(app.db, req.actor.eventId, uptoMin);
    app.hub.publish({ resource: 'guests' }, { resource: 'team' }, { resource: 'hampers' });
    return { ok: true };
  });

  // Put every sample record back. Founder only, with the password.
  app.post('/training/reset', { config: { roles: FOUNDER } }, async (req) => {
    const { password } = parse(z.object({ password: z.string().optional() }), req.body);
    await confirmPassword(app, req, password);
    await resetEventData(app.db, req.actor.eventId);
    await inTx(app.db, (tx) => audit(tx, req.actor, 'training.reset', 'events', req.actor.eventId, undefined, undefined));
    app.hub.publish({ resource: '*' });
    return { ok: true };
  });
}
