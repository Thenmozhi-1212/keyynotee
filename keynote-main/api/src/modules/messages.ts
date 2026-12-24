// The message schedule and its templates, and sending (guide B7).
// "Send" creates one message_log row per guest (Queued); a background worker sends them through a
// MessageSender. Today that is a fake sender that only writes to the log; a WhatsApp, SMS or email
// provider plugs in later without touching any other code.
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { z } from 'zod';
import { MESSAGE_STATUSES } from '@keynote/shared/constants';
import { fmtDate, istParts } from '@keynote/shared/dates';
import type { Message, MessageTemplate } from '@keynote/shared/types';
import type { Db } from '../db';
import type { GuestsTable } from '../db/schema';
import { inTx } from '../db/tx';
import { fail, notFound, parse } from '../http/errors';
import { PLANNERS } from '../http/roles';
import { audit } from '../lib/log';
import { idOf } from './common';

export interface OutgoingMessage {
  to: string;
  channel: 'whatsapp' | 'sms' | 'email';
  /** The filled-in text, for providers that send free text. */
  text: string;
  /** Which of our templates this is, and the values for its {fields}, for providers that need approved templates. */
  templateKey: string;
  fields: Record<string, string>;
}
export interface MessageSender {
  send(m: OutgoingMessage): Promise<{ providerId: string }>;
}

/** Writes to the server log instead of sending. Never logs the phone number or the text. */
export class FakeSender implements MessageSender {
  async send(m: OutgoingMessage) {
    const providerId = 'fake-' + randomUUID();
    console.log(`[fake ${m.channel}] message ${providerId} (${m.text.length} characters)`);
    return { providerId };
  }
}

type GuestFilter = (g: Pick<GuestsTable, 'reply' | 'group_key'> & { checked_in_at: Date | null }) => boolean;
/** Who each scheduled message goes to, by the audience named in the schedule. */
const AUDIENCES: Record<string, GuestFilter> = {
  'All invitees': () => true,
  'Not yet replied': (g) => g.reply === 'pending' || g.reply === 'waitlist',
  Confirmed: (g) => g.reply === 'confirmed',
  Attended: (g) => !!g.checked_in_at,
  Influencers: (g) => g.group_key === 'inf' && g.reply === 'confirmed',
};

const MAX_ATTEMPTS = 3;
/** Send only between 8 AM and 9 PM India time. */
export const inSendingHours = (at: Date) => {
  const m = istParts(at).min;
  return m >= 8 * 60 && m < 21 * 60;
};

export const fillTemplate = (body: string, f: Record<string, string>) => body.replace(/\{(\w+)\}/g, (all, k: string) => f[k] ?? all);

/** Send what is queued. Runs every few seconds; each row is locked so two workers never send it twice. */
export async function runMessageWorkerOnce(db: Db, sender: MessageSender, now = new Date()) {
  if (!inSendingHours(now)) return 0;
  const batch = await inTx(db, async (tx) => {
    const rows = await tx
      .selectFrom('message_log as l')
      .innerJoin('guests as g', 'g.id', 'l.guest_id')
      .innerJoin('messages as m', 'm.id', 'l.message_id')
      .innerJoin('events as e', 'e.id', 'l.event_id')
      .leftJoin('message_templates as t', (j) => j.onRef('t.event_id', '=', 'm.event_id').onRef('t.template_key', '=', 'm.template_key'))
      .select(['l.id', 'l.channel', 'l.attempts', 'g.name', 'g.phone', 'g.do_not_contact', 'g.deleted_at', 'e.date', 't.body', 'm.template_key'])
      .where('l.status', '=', 'Queued')
      .orderBy('l.created_at')
      .limit(50)
      .forUpdate('l')
      .skipLocked()
      .execute();
    for (const r of rows) await tx.updateTable('message_log').set({ attempts: r.attempts + 1 }).where('id', '=', r.id).execute();
    return rows;
  });
  for (const r of batch) {
    let set: { status: 'Sent' | 'Failed' | 'Skipped' | 'Queued'; reason?: string; provider_id?: string; sent_at?: Date };
    if (r.do_not_contact || r.deleted_at) set = { status: 'Skipped', reason: 'Do not contact' };
    else if (!r.phone) set = { status: 'Skipped', reason: 'No phone number' };
    else if (!r.body) set = { status: 'Skipped', reason: 'No template for this message' };
    else {
      try {
        const fields = { name: r.name.split(' ')[0], date: fmtDate(r.date), link: '' };
        const { providerId } = await sender.send({ to: r.phone, channel: r.channel, text: fillTemplate(r.body, fields), templateKey: r.template_key ?? '', fields });
        set = { status: 'Sent', provider_id: providerId, sent_at: new Date() };
      } catch (e) {
        const reason = e instanceof Error ? e.message.slice(0, 300) : 'Provider error';
        set = r.attempts + 1 >= MAX_ATTEMPTS ? { status: 'Failed', reason } : { status: 'Queued', reason };
      }
    }
    await db.updateTable('message_log').set(set).where('id', '=', r.id).execute();
  }
  return batch.length;
}

export function registerMessages(app: FastifyInstance) {
  app.get('/messages', { config: { roles: PLANNERS } }, async (req): Promise<Message[]> => {
    const rows = await app.db.selectFrom('messages').selectAll().where('event_id', '=', req.actor.eventId).orderBy('sort').execute();
    const counts = await app.db
      .selectFrom('message_log')
      .select(['message_id', 'status', (eb) => eb.fn.countAll<number>().as('n')])
      .where('event_id', '=', req.actor.eventId)
      .groupBy(['message_id', 'status'])
      .execute();
    return rows.map((m) => {
      const mine = counts.filter((c) => c.message_id === m.id);
      const n = (s: string) => Number(mine.find((c) => c.status === s)?.n ?? 0);
      return {
        id: m.id,
        name: m.name,
        to: m.audience,
        daysBefore: m.days_before,
        status: m.status,
        log: mine.length ? { queued: n('Queued'), sent: n('Sent'), failed: n('Failed'), skipped: n('Skipped') } : undefined,
      };
    });
  });

  app.get('/messages/templates', { config: { roles: PLANNERS } }, async (req): Promise<MessageTemplate[]> =>
    (await app.db.selectFrom('message_templates').select(['template_key as key', 'label', 'body']).where('event_id', '=', req.actor.eventId).orderBy('sort').execute()),
  );

  app.patch('/messages/:id', { config: { roles: PLANNERS } }, async (req) => {
    const { status } = parse(z.object({ status: z.enum(MESSAGE_STATUSES) }), req.body);
    const r = await app.db.updateTable('messages').set({ status }).where('id', '=', idOf(req)).where('event_id', '=', req.actor.eventId).executeTakeFirst();
    if (!Number(r.numUpdatedRows)) notFound('message_not_found', 'That message no longer exists.');
    app.hub.publish({ resource: 'messages' });
    return { ok: true };
  });

  // POST /messages/{id}/send — queue one copy per guest in the audience. A guest never gets the same
  // message twice, unless the producer chooses "Send again" (again: true starts a new batch).
  app.post('/messages/:id/send', { config: { roles: PLANNERS } }, async (req) => {
    const id = idOf(req);
    const { again, channel } = parse(z.object({ again: z.boolean().default(false), channel: z.enum(['whatsapp', 'sms', 'email']).default('whatsapp') }), req.body);
    const queued = await inTx(app.db, async (tx) => {
      const m = await tx.selectFrom('messages').selectAll().where('id', '=', id).where('event_id', '=', req.actor.eventId).forUpdate().executeTakeFirst();
      if (!m) notFound('message_not_found', 'That message no longer exists.');
      if (!m.template_key) fail(422, 'no_template', 'Choose the template for this message first.');
      const who = AUDIENCES[m.audience];
      if (!who) fail(422, 'unknown_audience', `The audience "${m.audience}" is not one the server knows.`);
      const last = await tx.selectFrom('message_log').select((eb) => eb.fn.max('batch').as('b')).where('message_id', '=', id).executeTakeFirst();
      const lastBatch = Number(last?.b ?? 0);
      if (lastBatch && !again) fail(409, 'already_sent', 'This message was already sent. Choose Send again to send it to everyone a second time.');
      const guests = await tx.selectFrom('guests').select(['id', 'reply', 'group_key', 'checked_in_at']).where('event_id', '=', req.actor.eventId).where('deleted_at', 'is', null).execute();
      const to = guests.filter(who);
      if (to.length) {
        await tx
          .insertInto('message_log')
          .values(to.map((g) => ({ id: randomUUID(), event_id: req.actor.eventId, message_id: id, guest_id: g.id, batch: lastBatch + 1, channel, status: 'Queued' as const, reason: null, provider_id: null, sent_at: null })))
          .execute();
      }
      await tx.updateTable('messages').set({ status: 'Sent', updated_at: sql<Date>`CURRENT_TIMESTAMP(6)` }).where('id', '=', id).execute();
      await audit(tx, req.actor, 'message.send', 'messages', id, undefined, { batch: lastBatch + 1, guests: to.length, channel });
      return to.length;
    });
    app.hub.publish({ resource: 'messages' });
    return { queued };
  });
}
