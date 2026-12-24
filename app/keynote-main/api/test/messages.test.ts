// Milestone 9: send to every guest with the fake sender; no guest gets the same message twice.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './helpers';
import { runMessageWorkerOnce, inSendingHours, fillTemplate, type MessageSender } from '../src/modules/messages';

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(() => t.close());

const noon = new Date('2026-11-10T06:30:00Z'); // 12:00 PM in India
const sent: string[] = [];
const sender: MessageSender = { send: async (m) => (sent.push(m.text), { providerId: 'test' }) };

describe('messages', () => {
  it('queues one copy per guest, sends them, and refuses a second send unless asked', async () => {
    const invite = (await t.as.producer('GET', '/messages')).body.find((m: { name: string }) => m.name.startsWith('Invitation'));
    const guests = (await t.as.producer('GET', '/guests')).body.length;
    const r = await t.as.producer('POST', `/messages/${invite.id}/send`, {});
    expect(r.body.queued).toBe(guests);
    expect((await t.as.producer('POST', `/messages/${invite.id}/send`, {})).body.code).toBe('already_sent');
    while ((await runMessageWorkerOnce(t.db, sender, noon)) > 0);
    const after = (await t.as.producer('GET', '/messages')).body.find((m: { id: string }) => m.id === invite.id);
    expect(after.log).toEqual({ queued: 0, sent: guests, failed: 0, skipped: 0 });
    expect(sent[0]).toMatch(/^Hi \w+, you are invited/);
    expect((await t.as.producer('POST', `/messages/${invite.id}/send`, { again: true })).body.queued).toBe(guests);
  });

  it('sends only between 8 AM and 9 PM India time', () => {
    expect(inSendingHours(noon)).toBe(true);
    expect(inSendingHours(new Date('2026-11-10T16:00:00Z'))).toBe(false); // 9:30 PM
    expect(inSendingHours(new Date('2026-11-10T02:00:00Z'))).toBe(false); // 7:30 AM
  });

  it('fills {name}, {date} and {link}, and leaves unknown fields alone', () => {
    expect(fillTemplate('Hi {name}, on {date} {x}', { name: 'Asha', date: '14 Nov' })).toBe('Hi Asha, on 14 Nov {x}');
  });

  it('is refused for the desk', async () => {
    expect((await t.as.desk('GET', '/messages')).status).toBe(403);
  });
});

describe('printable PDFs', () => {
  it('makes each PDF for planners only, with a clear file name, and logs it', async () => {
    for (const n of ['passes', 'seating', 'guests', 'call-sheet', 'summary']) {
      const r = await t.app.inject({ method: 'GET', url: `/api/v1/exports/${n}.pdf`, headers: { cookie: '' } });
      expect(r.statusCode).toBe(401);
      const res = await t.as.producer('GET', `/exports/${n}.pdf`);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(String(res.headers['content-disposition'])).toMatch(new RegExp(`keynote-.*-\\d{4}-\\d{2}-\\d{2}\\.pdf`));
      expect(String(res.body).startsWith('%PDF')).toBe(true);
      expect((await t.as.desk('GET', `/exports/${n}.pdf`)).status).toBe(403);
    }
    const logged = await t.db.selectFrom('audit_log').select('action').where('action', 'like', 'export.%').execute();
    expect(logged.length).toBeGreaterThanOrEqual(5);
  });
});

describe('WhatsApp sender', () => {
  const cfg = { token: 'tkn', phoneNumberId: '123', templates: { invite: 'w2f_invite' }, language: 'en' };
  const msg = { to: '+91 98765 43210', channel: 'whatsapp' as const, text: 'Hi Asha', templateKey: 'invite', fields: { name: 'Asha', date: 'Sat 14 Nov', link: '' } };

  it('reads its settings from the environment, and is off without a token', async () => {
    const { whatsAppConfigFromEnv } = await import('../src/lib/whatsapp');
    expect(whatsAppConfigFromEnv({})).toBeNull();
    expect(whatsAppConfigFromEnv({ WHATSAPP_TOKEN: 't', WHATSAPP_PHONE_NUMBER_ID: '1', WHATSAPP_TEMPLATES: 'invite=a, remind = b' })?.templates).toEqual({ invite: 'a', remind: 'b' });
  });

  it('uses the approved template with name and date, or plain text when there is none', async () => {
    const { WhatsAppSender, toWhatsAppNumber } = await import('../src/lib/whatsapp');
    const s = new WhatsAppSender(cfg);
    expect(s.body(msg)).toMatchObject({ to: '919876543210', type: 'template', template: { name: 'w2f_invite', components: [{ parameters: [{ text: 'Asha' }, { text: 'Sat 14 Nov' }] }] } });
    expect(s.body({ ...msg, templateKey: 'thanks' })).toMatchObject({ type: 'text', text: { body: 'Hi Asha' } });
    expect([toWhatsAppNumber('98765 43210'), toWhatsAppNumber('09876543210'), toWhatsAppNumber('123')]).toEqual(['919876543210', '919876543210', null]);
  });

  it('posts to the Cloud API, returns the message id, and turns errors into a reason', async () => {
    const { WhatsAppSender } = await import('../src/lib/whatsapp');
    const calls: { url: string; init: RequestInit }[] = [];
    const ok = (async (url: string, init: RequestInit) => (calls.push({ url, init }), new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }), { status: 200 }))) as unknown as typeof fetch;
    expect(await new WhatsAppSender(cfg, ok).send(msg)).toEqual({ providerId: 'wamid.1' });
    expect(calls[0].url).toBe('https://graph.facebook.com/v21.0/123/messages');
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe('Bearer tkn');
    const bad = (async () => new Response(JSON.stringify({ error: { message: 'Template name does not exist' } }), { status: 400 })) as unknown as typeof fetch;
    await expect(new WhatsAppSender(cfg, bad).send(msg)).rejects.toThrow('WhatsApp: Template name does not exist');
  });

  it('a failed send is retried, then marked Failed with the reason after 3 tries', async () => {
    const broken: MessageSender = { send: async () => { throw new Error('WhatsApp: rate limit'); } };
    const remind = (await t.as.producer('GET', '/messages')).body.find((m: { name: string }) => m.name === 'Reminder 1');
    await t.as.producer('POST', `/messages/${remind.id}/send`, {});
    for (let i = 0; i < 3; i++) await runMessageWorkerOnce(t.db, broken, noon);
    while ((await runMessageWorkerOnce(t.db, broken, noon)) > 0);
    const after = (await t.as.producer('GET', '/messages')).body.find((m: { id: string }) => m.id === remind.id);
    expect(after.log.queued).toBe(0);
    expect(after.log.failed).toBeGreaterThan(0);
    const row = await t.db.selectFrom('message_log').select(['reason', 'attempts']).where('message_id', '=', remind.id).where('status', '=', 'Failed').executeTakeFirstOrThrow();
    expect(row).toEqual({ reason: 'WhatsApp: rate limit', attempts: 3 });
  });
});
