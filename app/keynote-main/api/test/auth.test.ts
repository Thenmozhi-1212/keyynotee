// Milestone 1 acceptance: each role signs in and is refused what it may not do; 5 wrong passwords lock the account.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clientFor, signIn, startTestApp, type TestApp } from './helpers';

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(() => t.close());

describe('sign-in', () => {
  it('answers health without signing in', async () => {
    const r = await clientFor(t.app)('GET', '/health');
    expect(r.body).toEqual({ status: 'ok', database: 'ok' });
  });

  it('limits sign-in tries to 5 a minute per address', async () => {
    const anon = clientFor(t.app, '', '10.1.0.9');
    const codes = [];
    for (let i = 0; i < 6; i++) codes.push((await anon('POST', '/auth/login', { email: 'nobody@keynote.test', password: 'x' })).status);
    expect(codes).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it('refuses a request with no session (401) and one from another site (403)', async () => {
    expect((await clientFor(t.app)('GET', '/guests')).status).toBe(401);
    const r = await t.app.inject({ method: 'POST', url: '/api/v1/issues', headers: { 'content-type': 'application/json' }, payload: {} });
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe('csrf');
  });

  it('locks the account after 5 wrong passwords, even for the right one', async () => {
    const anon = clientFor(t.app, '', '10.1.0.1');
    for (let i = 0; i < 4; i++) expect((await anon('POST', '/auth/login', { email: 'vendor@keynote.test', password: 'wrong-password' })).body.code).toBe('bad_login');
    const fifth = await anon('POST', '/auth/login', { email: 'vendor@keynote.test', password: 'wrong-password' });
    expect(fifth.body.code).toBe('account_locked');
    // locked: even the right password is refused, from any address
    const right = await clientFor(t.app, '', '10.1.0.3')('POST', '/auth/login', { email: 'vendor@keynote.test', password: 'keynote-demo-2026' });
    expect(right.body.code).toBe('account_locked');
    await t.db.updateTable('users').set({ locked_until: null, failed_logins: 0 }).where('email', '=', 'vendor@keynote.test').execute();
  });

  it('signs a person out at once when their role changes', async () => {
    const cookie = await signIn(t.app, 'volunteer@keynote.test', undefined, '10.1.0.2');
    await t.db.updateTable('users').set({ role: 'desk' }).where('email', '=', 'volunteer@keynote.test').execute();
    const r = await clientFor(t.app, cookie)('GET', '/event');
    expect(r.body.code).toBe('role_changed');
    await t.db.updateTable('users').set({ role: 'volunteer' }).where('email', '=', 'volunteer@keynote.test').execute();
  });
});

describe('role policy: five endpoints per role', () => {
  const cases: [string, string, Record<string, number>][] = [
    ['GET', '/guests', { founder: 200, producer: 200, desk: 200, volunteer: 200, vendor: 403 }],
    ['GET', '/budget', { founder: 200, producer: 200, desk: 403, volunteer: 403, vendor: 403 }],
    ['GET', '/vendors', { founder: 200, producer: 200, desk: 403, volunteer: 403, vendor: 403 }],
    ['GET', '/production/cameras', { founder: 200, producer: 200, desk: 403, volunteer: 403, vendor: 200 }],
    ['GET', '/audit', { founder: 200, producer: 403, desk: 403, volunteer: 403, vendor: 403 }],
  ];
  for (const [method, path, expected] of cases) {
    it(`${method} ${path}`, async () => {
      for (const [role, status] of Object.entries(expected)) {
        const r = await t.as[role as keyof TestApp['as']](method as 'GET', path);
        expect([role, r.status]).toEqual([role, status]);
      }
    });
  }

  it('masks phone numbers for volunteers on the server', async () => {
    const full = (await t.as.desk('GET', '/guests')).body[0].phone as string;
    const masked = (await t.as.volunteer('GET', '/guests')).body[0].phone as string;
    expect(full).toMatch(/\d{5}$/);
    expect(masked.endsWith('•••••')).toBe(true);
    expect((await t.as.volunteer('GET', '/team')).body[0].phone.endsWith('•••••')).toBe(true);
  });

  it('sends pass tokens only to roles that hand out passes', async () => {
    expect((await t.as.desk('GET', '/guests')).body[0].passToken).toBeTruthy();
    expect((await t.as.volunteer('GET', '/guests')).body[0].passToken).toBeUndefined();
  });

  it('shows volunteers only their own tasks, and lets them change only those', async () => {
    const mine = (await t.as.volunteer('GET', '/tasks')).body as { id: string }[];
    const all = (await t.as.producer('GET', '/tasks')).body as { id: string }[];
    expect(mine.length).toBeLessThan(all.length);
    const other = all.find((x) => !mine.some((m) => m.id === x.id))!;
    expect((await t.as.volunteer('PATCH', `/tasks/${other.id}`, { status: 'Done' })).status).toBe(403);
  });
});
