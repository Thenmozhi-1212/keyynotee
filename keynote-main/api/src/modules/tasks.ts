// Tasks, and the team.
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AREAS, AREA_DIVISION, TASK_STATUSES } from '@keynote/shared/constants';
import { inTx } from '../db/tx';
import { fail, notFound, parse } from '../http/errors';
import { ALL, DESK, PLANNERS } from '../http/roles';
import { audit } from '../lib/log';
import { toMember, toTask } from './dto';
import { idOf, viewOf } from './common';

const PRIORITY = z.enum(['High', 'Medium', 'Low']);

export function registerTasks(app: FastifyInstance) {
  // GET /tasks — volunteers and vendors see only the tasks they own.
  app.get('/tasks', { config: { roles: ALL } }, async (req) => {
    let q = app.db.selectFrom('tasks').selectAll().where('event_id', '=', req.actor.eventId);
    if (req.actor.role === 'volunteer' || req.actor.role === 'vendor') q = q.where('owner_id', '=', req.actor.teamMemberId ?? '-');
    const rows = await q.orderBy('sort').orderBy('created_at').execute();
    return rows.map(toTask);
  });

  // POST /tasks — the division comes from the area, and the owner is that division's lead.
  const newTask = z.object({
    title: z.string().trim().min(1, 'Enter the task first').max(300),
    area: z.string().refine((a) => a in AREAS, 'Choose an area'),
    daysBefore: z.number().int().min(-60).max(365),
    priority: PRIORITY.default('Medium'),
    note: z.string().max(2000).default(''),
  });
  app.post('/tasks', { config: { roles: PLANNERS } }, async (req, reply) => {
    const t = parse(newTask, req.body);
    const divisionId = AREA_DIVISION[t.area];
    const lead = await app.db.selectFrom('team_members').select('id').where('event_id', '=', req.actor.eventId).where('division_id', '=', divisionId).where('is_lead', '=', 1).executeTakeFirst();
    const id = randomUUID();
    const row = { id, event_id: req.actor.eventId, title: t.title, area: t.area, division_id: divisionId, owner_id: lead?.id ?? null, days_before: t.daysBefore, status: 'To do' as const, priority: t.priority, note: t.note, blocked_reason: null, blocked_at: null, completed_at: null, sort: 100_000 };
    await inTx(app.db, async (tx) => {
      await tx.insertInto('tasks').values(row).execute();
      await audit(tx, req.actor, 'task.create', 'tasks', id, undefined, row);
    });
    app.hub.publish({ resource: 'tasks', id });
    reply.code(201);
    return toTask(await app.db.selectFrom('tasks').selectAll().where('id', '=', id).executeTakeFirstOrThrow());
  });

  // PATCH /tasks/{id} — Done records when; Blocked needs a reason. A volunteer changes only their own task's status.
  const patch = z.object({
    status: z.enum(TASK_STATUSES).optional(),
    reason: z.string().trim().max(1000).optional(),
    priority: PRIORITY.optional(),
    note: z.string().max(2000).optional(),
    ownerId: z.string().nullable().optional(),
    rowVersion: z.number().int().optional(),
  });
  app.patch('/tasks/:id', { config: { roles: ['founder', 'producer', 'volunteer'] } }, async (req) => {
    const id = idOf(req);
    const p = parse(patch, req.body);
    await inTx(app.db, async (tx) => {
      const t = await tx.selectFrom('tasks').selectAll().where('id', '=', id).where('event_id', '=', req.actor.eventId).forUpdate().executeTakeFirst();
      if (!t) notFound('task_not_found', 'That task no longer exists.');
      if (req.actor.role === 'volunteer') {
        if (t.owner_id !== req.actor.teamMemberId) fail(403, 'forbidden', 'You can change only the tasks you own.');
        if (p.priority !== undefined || p.note !== undefined || p.ownerId !== undefined) fail(403, 'forbidden', 'You can change only the status of your task.');
      }
      // An edit made on an old copy is refused, so nobody overwrites a newer change without seeing it.
      if (p.rowVersion !== undefined && p.rowVersion !== t.row_version) fail(409, 'stale_version', 'Someone changed this task a moment ago. Check the newer version and try again.');
      const set: Record<string, unknown> = {};
      if (p.status && p.status !== t.status) {
        if (p.status === 'Blocked') {
          if (!p.reason) fail(422, 'reason_required', 'Say what is blocking the task.');
          set.blocked_reason = p.reason;
          set.blocked_at = new Date();
        } else {
          set.blocked_reason = null;
          set.blocked_at = null;
        }
        set.completed_at = p.status === 'Done' ? new Date() : null;
        set.status = p.status;
      }
      if (p.priority) set.priority = p.priority;
      if (p.note !== undefined) set.note = p.note;
      if (p.ownerId !== undefined) set.owner_id = p.ownerId;
      if (!Object.keys(set).length) return;
      await tx.updateTable('tasks').set((eb) => ({ ...set, row_version: eb('row_version', '+', 1) })).where('id', '=', id).execute();
      await audit(tx, req.actor, 'task.update', 'tasks', id, { status: t.status, priority: t.priority, note: t.note, owner_id: t.owner_id }, set);
    });
    app.hub.publish({ resource: 'tasks', id });
    return toTask(await app.db.selectFrom('tasks').selectAll().where('id', '=', id).executeTakeFirstOrThrow());
  });

  /* ---------- team ---------- */

  const findMember = async (eventId: string, id: string) => {
    const t = await app.db.selectFrom('team_members').selectAll().where('id', '=', id).where('event_id', '=', eventId).executeTakeFirst();
    if (!t) notFound('member_not_found', 'That person is not on the team list.');
    return t;
  };

  // GET /team — volunteers and vendors see phone numbers masked.
  app.get('/team', { config: { roles: ALL } }, async (req) => {
    const rows = await app.db.selectFrom('team_members').selectAll().where('event_id', '=', req.actor.eventId).orderBy('sort').execute();
    const view = viewOf(app, req);
    return rows.map((r) => toMember(r, view));
  });

  const newMember = z.object({
    name: z.string().trim().min(1, 'Enter a name').max(120),
    divisionId: z.string().min(1, 'Choose a division'),
    kind: z.enum(['BINI', 'Intern', 'Vendor']),
    role: z.string().trim().max(120).default(''),
    phone: z.string().trim().max(32).default(''),
  });
  app.post('/team', { config: { roles: PLANNERS } }, async (req, reply) => {
    const m = parse(newMember, req.body);
    const d = await app.db.selectFrom('divisions').selectAll().where('event_id', '=', req.actor.eventId).where('id', '=', m.divisionId).executeTakeFirst();
    if (!d) fail(422, 'invalid_division', 'Choose a division.');
    const id = randomUUID();
    const row = { id, event_id: req.actor.eventId, division_id: d.id, name: m.name, role: m.role || 'Volunteer', kind: m.kind, phone: m.phone, call_time: d.call_time, is_lead: false, is_deputy: false, arrived_at: null, meal_at: null, sort: 100_000 };
    await inTx(app.db, async (tx) => {
      await tx.insertInto('team_members').values(row).execute();
      await audit(tx, req.actor, 'team.create', 'team_members', id, undefined, row);
    });
    app.hub.publish({ resource: 'team', id });
    reply.code(201);
    return toMember(await findMember(req.actor.eventId, id), viewOf(app, req));
  });

  // POST /team/{id}/arrived — mark arrived with the time, or undo.
  app.post('/team/:id/arrived', { config: { roles: PLANNERS } }, async (req) => {
    const id = idOf(req);
    const t = await findMember(req.actor.eventId, id);
    await app.db.updateTable('team_members').set({ arrived_at: t.arrived_at ? null : new Date() }).where('id', '=', id).execute();
    app.hub.publish({ resource: 'team', id });
    return toMember(await findMember(req.actor.eventId, id), viewOf(app, req));
  });

  // POST /team/{id}/meal — crew meal served, or undo.
  app.post('/team/:id/meal', { config: { roles: DESK } }, async (req) => {
    const id = idOf(req);
    const t = await findMember(req.actor.eventId, id);
    await app.db.updateTable('team_members').set({ meal_at: t.meal_at ? null : new Date() }).where('id', '=', id).execute();
    app.hub.publish({ resource: 'team', id });
    return toMember(await findMember(req.actor.eventId, id), viewOf(app, req));
  });
}
