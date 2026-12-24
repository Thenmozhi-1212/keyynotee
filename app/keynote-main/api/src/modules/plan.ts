// Vendors, budget, hamper stock, production lists and the issue log.
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { VENDOR_STATUSES } from '@keynote/shared/types';
import { CARD_STATUSES, CONTENT_STATUSES, EQUIP_STATES, ISSUE_STATUSES } from '@keynote/shared/constants';
import { inTx } from '../db/tx';
import { notFound, parse } from '../http/errors';
import { ALL, DESK, FOUNDER, PLANNERS, PRODUCTION } from '../http/roles';
import { audit } from '../lib/log';
import { toBudgetLine, toComponent, toIssue, toKit, toVendor } from './dto';
import { idOf } from './common';

const money = z.number().int().min(0, 'Amounts cannot be negative').nullable();
const count = z.number().int().min(0, 'Counts cannot be negative');

export function registerPlan(app: FastifyInstance) {
  const ev = (req: FastifyRequest) => req.actor.eventId;

  /* ---------- vendors (founder and producer only: quotes are budget) ---------- */

  app.get('/vendors', { config: { roles: PLANNERS } }, async (req) => {
    const rows = await app.db.selectFrom('vendors').selectAll().where('event_id', '=', ev(req)).orderBy('sort').orderBy('created_at').execute();
    return rows.map(toVendor);
  });

  const vendorBody = z.object({
    category: z.string().trim().min(1, 'Enter a category').max(120),
    name: z.string().trim().max(200).default('To be shortlisted'),
    contact: z.string().trim().max(120).default(''),
    quote: money.default(null),
    daysBefore: z.number().int().min(-60).max(365),
    notes: z.string().max(2000).default(''),
  });
  app.post('/vendors', { config: { roles: PLANNERS } }, async (req, reply) => {
    const v = parse(vendorBody, req.body);
    const id = randomUUID();
    const row = { id, event_id: ev(req), category: v.category, name: v.name || 'To be shortlisted', contact: v.contact, status: 'Enquiry' as const, quote: v.quote, advance: null, days_before: v.daysBefore, notes: v.notes, sort: 100_000 };
    await inTx(app.db, async (tx) => {
      await tx.insertInto('vendors').values(row).execute();
      await audit(tx, req.actor, 'vendor.create', 'vendors', id, undefined, row);
    });
    app.hub.publish({ resource: 'vendors', id });
    reply.code(201);
    return toVendor(await app.db.selectFrom('vendors').selectAll().where('id', '=', id).executeTakeFirstOrThrow());
  });

  const vendorPatch = vendorBody.partial().extend({ status: z.enum(VENDOR_STATUSES).optional(), advance: money.optional() });
  app.patch('/vendors/:id', { config: { roles: PLANNERS } }, async (req) => {
    const id = idOf(req);
    const p = parse(vendorPatch, req.body);
    await inTx(app.db, async (tx) => {
      const before = await tx.selectFrom('vendors').selectAll().where('id', '=', id).where('event_id', '=', ev(req)).forUpdate().executeTakeFirst();
      if (!before) notFound('vendor_not_found', 'That vendor line no longer exists.');
      const set = {
        category: p.category,
        name: p.name,
        contact: p.contact,
        quote: p.quote,
        advance: p.advance,
        days_before: p.daysBefore,
        notes: p.notes,
        status: p.status,
      };
      await tx.updateTable('vendors').set((eb) => ({ ...set, row_version: eb('row_version', '+', 1) })).where('id', '=', id).execute();
      await audit(tx, req.actor, 'vendor.update', 'vendors', id, before, set);
    });
    app.hub.publish({ resource: 'vendors', id });
    return toVendor(await app.db.selectFrom('vendors').selectAll().where('id', '=', id).executeTakeFirstOrThrow());
  });

  /* ---------- budget: the producer reads it, the founder changes it ---------- */

  app.get('/budget', { config: { roles: PLANNERS } }, async (req) => {
    const rows = await app.db.selectFrom('budget_lines').selectAll().where('event_id', '=', ev(req)).orderBy('sort').execute();
    return rows.map(toBudgetLine);
  });

  app.patch('/budget/:id', { config: { roles: FOUNDER } }, async (req) => {
    const id = idOf(req);
    const p = parse(z.object({ planned: money.optional(), paid: money.optional(), note: z.string().max(2000).optional() }), req.body);
    await inTx(app.db, async (tx) => {
      const before = await tx.selectFrom('budget_lines').selectAll().where('id', '=', id).where('event_id', '=', ev(req)).forUpdate().executeTakeFirst();
      if (!before) notFound('line_not_found', 'That budget line no longer exists.');
      await tx.updateTable('budget_lines').set((eb) => ({ ...p, row_version: eb('row_version', '+', 1) })).where('id', '=', id).execute();
      await audit(tx, req.actor, 'budget.update', 'budget_lines', id, before, p);
    });
    app.hub.publish({ resource: 'budget', id });
    return toBudgetLine(await app.db.selectFrom('budget_lines').selectAll().where('id', '=', id).executeTakeFirstOrThrow());
  });

  /* ---------- hamper stock ---------- */

  app.get('/hampers/kits', { config: { roles: DESK } }, async (req) => {
    const rows = await app.db.selectFrom('hamper_kits').selectAll().where('event_id', '=', ev(req)).orderBy('sort').execute();
    return rows.map(toKit);
  });

  app.get('/hampers/components', { config: { roles: DESK } }, async (req) => {
    const rows = await app.db.selectFrom('hamper_components').selectAll().where('event_id', '=', ev(req)).orderBy('sort').execute();
    return rows.map(toComponent);
  });

  const KIT = z.enum(['inf', 'int', 'biz', 'fam']);
  app.patch('/hampers/kits/:key', { config: { roles: DESK } }, async (req) => {
    const { key } = parse(z.object({ key: KIT }), req.params);
    const p = parse(z.object({ ordered: count.optional(), received: count.optional(), packed: count.optional() }), req.body);
    await inTx(app.db, async (tx) => {
      const before = await tx.selectFrom('hamper_kits').selectAll().where('event_id', '=', ev(req)).where('kit_key', '=', key).forUpdate().executeTakeFirst();
      if (!before) notFound('kit_not_found', 'That kit does not exist.');
      await tx.updateTable('hamper_kits').set((eb) => ({ ...p, row_version: eb('row_version', '+', 1) })).where('event_id', '=', ev(req)).where('kit_key', '=', key).execute();
      await audit(tx, req.actor, 'hamper_kit.update', 'hamper_kits', key, before, p);
    });
    app.hub.publish({ resource: 'hampers' });
    return toKit(await app.db.selectFrom('hamper_kits').selectAll().where('event_id', '=', ev(req)).where('kit_key', '=', key).executeTakeFirstOrThrow());
  });

  app.patch('/hampers/components/:id', { config: { roles: DESK } }, async (req) => {
    const id = idOf(req);
    const p = parse(z.object({ received: count }), req.body);
    const r = await app.db.updateTable('hamper_components').set(p).where('id', '=', id).where('event_id', '=', ev(req)).executeTakeFirst();
    if (!Number(r.numUpdatedRows)) notFound('component_not_found', 'That item does not exist.');
    app.hub.publish({ resource: 'components' });
    return toComponent(await app.db.selectFrom('hamper_components').selectAll().where('id', '=', id).executeTakeFirstOrThrow());
  });

  /* ---------- production: content, cameras, equipment, tech run, stage checks ---------- */

  app.get('/production/content', { config: { roles: PRODUCTION } }, async (req) =>
    (await app.db.selectFrom('content_pieces').select(['id', 'name', 'kind', 'status']).where('event_id', '=', ev(req)).orderBy('sort').execute()),
  );
  app.get('/production/cameras', { config: { roles: PRODUCTION } }, async (req) =>
    (await app.db.selectFrom('cameras').select(['id', 'number', 'name', 'position', 'framing', 'operator', 'card']).where('event_id', '=', ev(req)).orderBy('sort').execute()),
  );
  app.get('/production/equipment', { config: { roles: PRODUCTION } }, async (req) =>
    (await app.db.selectFrom('equipment_items').select(['id', 'category', 'name', 'state']).where('event_id', '=', ev(req)).orderBy('sort').execute()),
  );
  app.get('/production/tech', { config: { roles: PRODUCTION } }, async (req) =>
    (await app.db.selectFrom('tech_checks').select(['id', 'text', 'passed']).where('event_id', '=', ev(req)).orderBy('sort').execute()).map((r) => ({ ...r, passed: !!r.passed })),
  );
  // Stage checks sit on the Run of show page, which everyone can open.
  app.get('/production/stage', { config: { roles: ALL } }, async (req) =>
    (await app.db.selectFrom('stage_checks').select(['check_key as key', 'label', 'done']).where('event_id', '=', ev(req)).orderBy('sort').execute()).map((r) => ({ ...r, done: !!r.done })),
  );

  const notThere = () => notFound('not_found', 'That item no longer exists.');
  const touched = (n: bigint | number) => Number(n) > 0 || notThere();

  app.patch('/production/content/:id', { config: { roles: PRODUCTION } }, async (req) => {
    const { status } = parse(z.object({ status: z.enum(CONTENT_STATUSES) }), req.body);
    touched((await app.db.updateTable('content_pieces').set({ status }).where('id', '=', idOf(req)).where('event_id', '=', ev(req)).executeTakeFirst()).numUpdatedRows);
    app.hub.publish({ resource: 'content' });
    return { ok: true };
  });
  app.patch('/production/cameras/:id', { config: { roles: PRODUCTION } }, async (req) => {
    const p = parse(z.object({ operator: z.string().trim().max(120).optional(), card: z.enum(CARD_STATUSES).optional() }), req.body);
    touched((await app.db.updateTable('cameras').set(p).where('id', '=', idOf(req)).where('event_id', '=', ev(req)).executeTakeFirst()).numUpdatedRows);
    app.hub.publish({ resource: 'cameras' });
    return { ok: true };
  });
  app.patch('/production/equipment/:id', { config: { roles: PRODUCTION } }, async (req) => {
    const { state } = parse(z.object({ state: z.enum(EQUIP_STATES) }), req.body);
    touched((await app.db.updateTable('equipment_items').set({ state }).where('id', '=', idOf(req)).where('event_id', '=', ev(req)).executeTakeFirst()).numUpdatedRows);
    app.hub.publish({ resource: 'equipment' });
    return { ok: true };
  });
  app.patch('/production/tech/:id', { config: { roles: PRODUCTION } }, async (req) => {
    const { passed } = parse(z.object({ passed: z.boolean() }), req.body);
    touched((await app.db.updateTable('tech_checks').set({ passed }).where('id', '=', idOf(req)).where('event_id', '=', ev(req)).executeTakeFirst()).numUpdatedRows);
    app.hub.publish({ resource: 'tech' });
    return { ok: true };
  });
  app.patch('/production/stage/:id', { config: { roles: PLANNERS } }, async (req) => {
    const { done } = parse(z.object({ done: z.boolean() }), req.body);
    touched((await app.db.updateTable('stage_checks').set({ done }).where('check_key', '=', idOf(req)).where('event_id', '=', ev(req)).executeTakeFirst()).numUpdatedRows);
    app.hub.publish({ resource: 'stage' });
    return { ok: true };
  });

  /* ---------- issues: anyone logs one in ten seconds; the producer closes them ---------- */

  app.get('/issues', { config: { roles: ALL } }, async (req) => {
    const rows = await app.db.selectFrom('issues').selectAll().where('event_id', '=', ev(req)).orderBy('created_at', 'desc').execute();
    return rows.map(toIssue);
  });

  const newIssue = z.object({
    text: z.string().trim().min(1, 'Describe the issue').max(2000),
    area: z.string().trim().min(1).max(60),
    severity: z.enum(['Low', 'Medium', 'High', 'Critical']),
    owner: z.string().trim().max(120).default(''),
  });
  app.post('/issues', { config: { roles: ALL } }, async (req, reply) => {
    const i = parse(newIssue, req.body);
    const id = randomUUID();
    await app.db.insertInto('issues').values({ id, event_id: ev(req), ...i, status: 'Open', note: '', created_by: req.actor.userId, resolved_at: null }).execute();
    app.hub.publish({ resource: 'issues', id });
    reply.code(201);
    return toIssue(await app.db.selectFrom('issues').selectAll().where('id', '=', id).executeTakeFirstOrThrow());
  });

  app.patch('/issues/:id', { config: { roles: PLANNERS } }, async (req) => {
    const id = idOf(req);
    const p = parse(z.object({ status: z.enum(ISSUE_STATUSES).optional(), note: z.string().max(2000).optional() }), req.body);
    await inTx(app.db, async (tx) => {
      const before = await tx.selectFrom('issues').selectAll().where('id', '=', id).where('event_id', '=', ev(req)).forUpdate().executeTakeFirst();
      if (!before) notFound('issue_not_found', 'That issue no longer exists.');
      const set = { ...p, resolved_at: p.status === 'Resolved' ? new Date() : p.status ? null : before.resolved_at };
      await tx.updateTable('issues').set((eb) => ({ ...set, row_version: eb('row_version', '+', 1) })).where('id', '=', id).execute();
      await audit(tx, req.actor, 'issue.update', 'issues', id, { status: before.status }, p);
    });
    app.hub.publish({ resource: 'issues', id });
    return toIssue(await app.db.selectFrom('issues').selectAll().where('id', '=', id).executeTakeFirstOrThrow());
  });
}
