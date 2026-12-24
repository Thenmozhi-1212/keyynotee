// Event-day rules (guide B4) and the concurrency, sync and pass checks (B6, B7, B10).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findGuest, startTestApp, type TestApp } from './helpers';

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(() => t.close());

const checkIns = async (guestId: string) =>
  Number((await t.db.selectFrom('activity_log').select((eb) => eb.fn.countAll<number>().as('n')).where('guest_id', '=', guestId).where('kind', '=', 'check_in').executeTakeFirstOrThrow()).n);

describe('check-in', () => {
  it('refuses a guest who is not confirmed', async () => {
    const g = await findGuest(t, (x) => x.reply === 'pending');
    const r = await t.as.desk('POST', `/guests/${g.id}/check-in`);
    expect([r.status, r.body.code, r.body.message]).toEqual([409, 'not_confirmed', 'Not confirmed. Call the producer.']);
  });

  it('checks in once, allots a seat if needed, and refuses a second scan with the time', async () => {
    const g = await findGuest(t, (x) => x.reply === 'confirmed' && !x.seatId && x.group === 'int');
    const r = await t.as.desk('POST', `/guests/${g.id}/check-in`);
    expect(r.status).toBe(200);
    expect(r.body.guest.checkedInAt).toBeTruthy();
    expect(r.body.seatId).toBeTruthy();
    const again = await t.as.desk('POST', `/guests/${g.id}/check-in`);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('already_checked_in');
    expect(again.body.message).toMatch(/^Already checked in at \d{1,2}:\d{2} [AP]M\. Do not scan again\.$/);
  });

  it('20 check-ins for the same guest at once: exactly one succeeds', async () => {
    const g = await findGuest(t, (x) => x.reply === 'confirmed' && !x.checkedInAt && x.seatId);
    const results = await Promise.all(Array.from({ length: 20 }, () => t.as.desk('POST', `/guests/${g.id}/check-in`)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.body.code === 'already_checked_in')).toHaveLength(19);
    expect(await checkIns(g.id)).toBe(1);
  });

  it('never gives one seat to two guests checked in at the same moment', async () => {
    const r = await t.as.founder('GET', '/guests');
    const unseated = r.body.filter((x: { reply: string; seatId?: string; checkedInAt?: string }) => x.reply === 'confirmed' && !x.seatId && !x.checkedInAt).slice(0, 6);
    expect(unseated.length).toBeGreaterThan(1);
    const res = await Promise.all(unseated.map((g: { id: string }) => t.as.desk('POST', `/guests/${g.id}/check-in`)));
    const seats = res.filter((x) => x.status === 200).map((x) => x.body.seatId);
    expect(new Set(seats).size).toBe(seats.length);
  });

  it('undo keeps the seat', async () => {
    const g = await findGuest(t, (x) => x.checkedInAt && x.seatId);
    const r = await t.as.desk('DELETE', `/guests/${g.id}/check-in`);
    expect(r.body.checkedInAt).toBeUndefined();
    expect(r.body.seatId).toBe(g.seatId);
  });
});

describe('snacks and hampers', () => {
  it('serves a snack only after check-in, and only once', async () => {
    const out = await findGuest(t, (x) => x.reply === 'confirmed' && !x.checkedInAt);
    expect((await t.as.desk('POST', `/guests/${out.id}/snack`)).body.code).toBe('not_checked_in');
    await t.as.desk('POST', `/guests/${out.id}/check-in`);
    expect((await t.as.desk('POST', `/guests/${out.id}/snack`)).status).toBe(200);
    expect((await t.as.desk('POST', `/guests/${out.id}/snack`)).body.code).toBe('already_served');
  });

  it('asks influencers for the release, checks stock, issues once, and void returns stock', async () => {
    const g = await findGuest(t, (x) => x.group === 'inf' && x.reply === 'confirmed' && !x.releaseSignedAt && !x.checkedInAt);
    await t.as.desk('POST', `/guests/${g.id}/check-in`);
    expect((await t.as.desk('POST', `/guests/${g.id}/hamper`)).body.code).toBe('release_missing');
    await t.as.desk('POST', `/guests/${g.id}/release`, { signed: true });
    expect((await t.as.desk('POST', `/guests/${g.id}/hamper`)).body.code).toBe('out_of_stock');
    await t.as.desk('PATCH', '/hampers/kits/inf', { received: 1 });
    const issued = await t.as.desk('POST', `/guests/${g.id}/hamper`);
    expect(issued.body.hamper).toMatchObject({ kit: 'inf', issuedBy: 'Check-in desk (sample)' });
    expect((await t.as.desk('POST', `/guests/${g.id}/hamper`)).body.code).toBe('already_issued');
    // stock is now 0, so the next influencer is refused until the void puts one back
    await t.as.desk('DELETE', `/guests/${g.id}/hamper`);
    expect((await t.as.desk('POST', `/guests/${g.id}/hamper`)).status).toBe(200);
  });
});

describe('passes', () => {
  it('scans a signed token, refuses a changed one, and refuses an old one after reissue', async () => {
    const g = await findGuest(t, (x) => x.reply === 'confirmed');
    const ok = await t.as.desk('GET', `/scan/${encodeURIComponent(g.passToken)}`);
    expect(ok.body.id).toBe(g.id);
    const tampered = g.passToken.slice(0, -1) + (g.passToken.endsWith('A') ? 'B' : 'A');
    expect((await t.as.desk('GET', `/scan/${encodeURIComponent(tampered)}`)).body.code).toBe('invalid_token');
    const forged = g.passToken.replace(g.passCode, 'W2F-INF-999');
    expect((await t.as.desk('GET', `/scan/${encodeURIComponent(forged)}`)).body.code).toBe('invalid_token');
    await t.as.producer('POST', `/guests/${g.id}/pass/reissue`);
    expect((await t.as.desk('GET', `/scan/${encodeURIComponent(g.passToken)}`)).body.code).toBe('pass_revoked');
  });

  it('makes pass codes on the server: W2F, the group and the next number', async () => {
    const r = await t.as.producer('POST', '/guests', { name: 'Test Guest', group: 'fam', reply: 'confirmed' });
    expect(r.status).toBe(201);
    expect(r.body.passCode).toBe('W2F-FAM-012');
  });

  it('a desk walk-in is confirmed, noted, and raises an issue for the producer', async () => {
    const r = await t.as.desk('POST', '/guests', { name: 'Walk In', group: 'inf', walkIn: true });
    expect(r.body).toMatchObject({ reply: 'confirmed', notes: 'Walk-in' });
    expect((await t.as.desk('POST', '/guests', { name: 'Not a walk-in', group: 'inf' })).status).toBe(403);
    const issues = (await t.as.producer('GET', '/issues')).body as { text: string }[];
    expect(issues.some((i) => i.text.includes('Walk In'))).toBe(true);
  });
});

describe('retries and offline sync', () => {
  it('the same Idempotency-Key twice returns the first answer and does nothing again', async () => {
    const g = await findGuest(t, (x) => x.reply === 'confirmed' && !x.checkedInAt);
    const key = randomUUID();
    const a = await t.as.desk('POST', `/guests/${g.id}/check-in`, undefined, { 'idempotency-key': key });
    const b = await t.as.desk('POST', `/guests/${g.id}/check-in`, undefined, { 'idempotency-key': key });
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(b.headers['idempotent-replay']).toBe('true');
    expect(b.body).toEqual(a.body);
    expect(await checkIns(g.id)).toBe(1);
  });

  it('three offline check-ins sent twice: the server has exactly three', async () => {
    const r = await t.as.founder('GET', '/guests');
    const three = r.body.filter((x: { reply: string; checkedInAt?: string; seatId?: string }) => x.reply === 'confirmed' && !x.checkedInAt && x.seatId).slice(0, 3);
    const operations = three.map((g: { id: string }) => ({ operationId: randomUUID(), method: 'POST', path: `/guests/${g.id}/check-in` }));
    const first = await t.as.desk('POST', '/sync', { operations });
    expect(first.body.results.every((x: { ok: boolean }) => x.ok)).toBe(true);
    const second = await t.as.desk('POST', '/sync', { operations });
    expect(second.body.results.every((x: { ok: boolean }) => x.ok)).toBe(true);
    for (const g of three) expect(await checkIns(g.id)).toBe(1);
  });

  it('a guest checked in at another desk first comes back as a rejection, never dropped', async () => {
    const g = await findGuest(t, (x) => x.reply === 'confirmed' && !x.checkedInAt && x.seatId);
    await t.as.producer('POST', `/guests/${g.id}/check-in`);
    const r = await t.as.desk('POST', '/sync', { operations: [{ operationId: randomUUID(), method: 'POST', path: `/guests/${g.id}/check-in` }] });
    expect(r.body.results[0]).toMatchObject({ ok: false, status: 409, code: 'already_checked_in' });
  });

  it('refuses actions that cannot be saved offline', async () => {
    const r = await t.as.desk('POST', '/sync', { operations: [{ operationId: randomUUID(), method: 'POST', path: '/training/reset' }] });
    expect(r.body.results[0].code).toBe('not_syncable');
  });
});

describe('seats, replies and parking', () => {
  it('a guest who is no longer confirmed loses their seat and parking slot', async () => {
    const parked = (await t.as.desk('GET', '/parking')).body.find((p: { ownerKind: string; slot: string }) => p.ownerKind === 'guest' && p.slot.startsWith('A'));
    const g = (await t.as.founder('GET', `/guests/${parked.ownerId}`)).body;
    expect(g.seatId).toBeTruthy();
    const r = await t.as.producer('POST', `/guests/${g.id}/reply`, { reply: 'declined' });
    expect(r.body.seatId).toBeUndefined();
    expect((await t.as.desk('GET', '/parking')).body.some((p: { ownerId: string }) => p.ownerId === g.id)).toBe(false);
  });

  it('refuses a taken seat and a seat in another zone', async () => {
    const all = (await t.as.founder('GET', '/guests')).body;
    const a = all.find((x: { group: string; seatId?: string }) => x.group === 'inf' && x.seatId);
    const b = all.find((x: { id: string; group: string; reply: string; role: string }) => x.group === 'inf' && x.reply === 'confirmed' && x.role !== 'Model' && x.id !== a.id);
    expect((await t.as.desk('POST', `/seats/${a.seatId}/assign`, { guestId: b.id })).body.code).toBe('seat_taken');
    expect((await t.as.desk('POST', '/seats/A1/assign', { guestId: b.id })).body.code).toBe('wrong_zone'); // A1 is a friends seat
  });

  it('never gives one parking slot to two people, and one person holds one slot', async () => {
    const all = (await t.as.founder('GET', '/guests')).body.filter((x: { reply: string }) => x.reply === 'confirmed');
    const parking = (await t.as.desk('GET', '/parking')).body as { ownerId: string }[];
    const [x, y] = all.filter((g: { id: string }) => !parking.some((p) => p.ownerId === g.id));
    const both = await Promise.all([x, y].map((g) => t.as.desk('POST', '/parking/assign', { slot: 'A29', ownerKind: 'guest', ownerId: g.id })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = both[0].status === 200 ? x : y;
    expect((await t.as.desk('POST', '/parking/assign', { slot: 'A30', ownerKind: 'guest', ownerId: winner.id })).body.code).toBe('slot_taken');
  });
});

describe('tasks, dates and the run of show', () => {
  it('Blocked needs a reason; Done records when', async () => {
    const task = (await t.as.producer('GET', '/tasks')).body.find((x: { status: string }) => x.status === 'To do');
    expect((await t.as.producer('PATCH', `/tasks/${task.id}`, { status: 'Blocked' })).body.code).toBe('reason_required');
    expect((await t.as.producer('PATCH', `/tasks/${task.id}`, { status: 'Blocked', reason: 'Waiting on the venue' })).body.blockedReason).toBe('Waiting on the venue');
    expect((await t.as.producer('PATCH', `/tasks/${task.id}`, { status: 'Done' })).body.completedAt).toBeTruthy();
  });

  it('moving the event date asks for the password and moves the run of show with it', async () => {
    const before = (await t.as.founder('GET', '/run-of-show')).body;
    expect((await t.as.founder('PATCH', '/event', { date: '2026-11-15' })).body.code).toBe('password_required');
    const r = await t.as.founder('PATCH', '/event', { date: '2026-11-15', password: 'keynote-demo-2026' });
    expect(r.body.date).toBe('2026-11-15');
    const after = (await t.as.founder('GET', '/run-of-show')).body;
    expect(after.map((x: { start: string }) => x.start)).toEqual(before.map((x: { start: string }) => x.start));
    const row = await t.db.selectFrom('run_of_show_items').select('start_at').orderBy('start_at').executeTakeFirstOrThrow();
    expect(row.start_at.toISOString()).toBe('2026-11-15T09:00:00.000Z'); // 2:30 PM in India
  });

  it('"Running late" moves every later start by the same minutes', async () => {
    const rows = (await t.as.producer('GET', '/run-of-show')).body;
    await t.as.producer('POST', `/run-of-show/${rows[5].id}/late`, { minutes: 5 });
    const after = (await t.as.producer('GET', '/run-of-show')).body;
    expect(after[5].minutes).toBe(rows[5].minutes + 5);
    expect(after[4].start).toBe(rows[4].start);
    expect(after[6].start).not.toBe(rows[6].start);
  });
});

describe('exports', () => {
  it('the guest-list export has one row per guest, marked confidential', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/api/v1/exports/guests.csv' })).statusCode).toBe(401);
    expect((await t.as.desk('GET', '/exports/guests.csv')).status).toBe(403);
    const res = await t.as.producer('GET', '/exports/guests.csv');
    const lines = String(res.body).trim().split('\r\n');
    const guests = (await t.as.producer('GET', '/guests')).body.length;
    expect(lines[0]).toContain('Confidential - event use only');
    expect(lines.length - 2).toBe(guests);
    expect(String(res.headers['content-disposition'])).toMatch(/keynote-guest-list-\d{4}-\d{2}-\d{2}\.csv/);
  });
});

describe('import guests from a spreadsheet', () => {
  const rows = Array.from({ length: 120 }, (_, i) => ({ name: `Import Guest ${i + 1}`, group: ['Influencer', 'intern', 'biz', 'Friends'][i % 4], phone: `+91 00001 ${String(10000 + i)}`, diet: 'veg', reply: i % 2 ? 'confirmed' : '' }));

  it('a bad row saves nothing and says which row to fix', async () => {
    const bad = [...rows.slice(0, 3), { name: '', group: 'inf' }, { name: 'X', group: 'aliens' }];
    const r = await t.as.producer('POST', '/guests/import', { rows: bad });
    expect(r.body.created).toBe(0);
    expect(r.body.problems.map((p: { row: number }) => p.row)).toEqual([5, 6]);
  });

  it('adds 120 guests with server-made pass codes, and refuses the same phones twice', async () => {
    const before = (await t.as.producer('GET', '/guests')).body.length;
    expect((await t.as.producer('POST', '/guests/import', { rows, dryRun: true })).body).toEqual({ created: 0, ready: 120, problems: [] });
    const r = await t.as.producer('POST', '/guests/import', { rows });
    expect(r.body.created).toBe(120);
    const after = (await t.as.producer('GET', '/guests')).body;
    expect(after.length).toBe(before + 120);
    const codes = after.map((g: { passCode: string }) => g.passCode);
    expect(new Set(codes).size).toBe(codes.length);
    expect(after.find((g: { name: string }) => g.name === 'Import Guest 2')).toMatchObject({ group: 'int', reply: 'confirmed', diet: 'Veg' });
    expect((await t.as.producer('POST', '/guests/import', { rows: rows.slice(0, 2) })).body.problems).toHaveLength(2);
    expect((await t.as.desk('POST', '/guests/import', { rows })).status).toBe(403);
  });
});
