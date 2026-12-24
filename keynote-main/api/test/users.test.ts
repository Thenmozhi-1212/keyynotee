// User administration: no public sign-up; the founder adds people and sends a one-time invite link.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clientFor, signIn, startTestApp, type TestApp } from './helpers';

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(() => t.close());

const tokenOf = (path: string) => path.split('/').pop()!;

describe('users and invites', () => {
  it('only the founder manages users', async () => {
    expect((await t.as.producer('GET', '/users')).status).toBe(403);
    expect((await t.as.founder('GET', '/users')).body.length).toBe(5);
  });

  it('adds a person, who sets a password from the link once, then signs in', async () => {
    const team = (await t.as.founder('GET', '/team')).body;
    const r = await t.as.founder('POST', '/users', { email: 'Asha@Example.com', name: 'Asha', role: 'desk', teamMemberId: team[3].id });
    expect(r.status).toBe(201);
    expect(r.body.user).toMatchObject({ email: 'asha@example.com', role: 'desk', invitePending: true, teamMemberName: team[3].name });
    const token = tokenOf(r.body.invitePath);
    const anon = clientFor(t.app, '', '10.2.0.1');
    expect((await anon('POST', '/auth/login', { email: 'asha@example.com', password: '' })).status).toBe(400);
    expect((await anon('GET', `/auth/invite/${token}`)).body).toEqual({ name: 'Asha', email: 'asha@example.com' });
    expect((await anon('POST', `/auth/invite/${token}`, { password: 'short' })).body.code).toBe('bad_request');
    expect((await anon('POST', `/auth/invite/${token}`, { password: 'a-long-password' })).status).toBe(200);
    expect((await anon('POST', `/auth/invite/${token}`, { password: 'another-password' })).body.code).toBe('invite_invalid');
    const cookie = await signIn(t.app, 'asha@example.com', 'a-long-password', '10.2.0.2');
    expect((await clientFor(t.app, cookie)('GET', '/auth/me')).body.user.role).toBe('desk');
  });

  it('refuses a second account with the same email', async () => {
    expect((await t.as.founder('POST', '/users', { email: 'desk@keynote.test', name: 'X', role: 'desk' })).body.code).toBe('email_taken');
  });

  it('a role change or deactivation signs the person out at once; a new link replaces the password', async () => {
    const cookie = await signIn(t.app, 'asha@example.com', 'a-long-password', '10.2.0.3');
    const asha = (await t.as.founder('GET', '/users')).body.find((u: { email: string }) => u.email === 'asha@example.com');
    await t.as.founder('PATCH', `/users/${asha.id}`, { role: 'volunteer' });
    expect((await clientFor(t.app, cookie)('GET', '/event')).status).toBe(401);
    const again = await signIn(t.app, 'asha@example.com', 'a-long-password', '10.2.0.4');
    await t.as.founder('PATCH', `/users/${asha.id}`, { isActive: false });
    expect((await clientFor(t.app, again)('GET', '/event')).status).toBe(401);
    await t.as.founder('PATCH', `/users/${asha.id}`, { isActive: true });
    const link = await t.as.founder('POST', `/users/${asha.id}/invite`);
    const anon = clientFor(t.app, '', '10.2.0.5');
    expect((await anon('POST', '/auth/login', { email: 'asha@example.com', password: 'a-long-password' })).body.code).toBe('bad_login');
    expect((await anon('POST', `/auth/invite/${tokenOf(link.body.invitePath)}`, { password: 'a-new-long-password' })).status).toBe(200);
  });

  it('the founder cannot lock themselves out', async () => {
    const me = (await t.as.founder('GET', '/users')).body.find((u: { email: string }) => u.email === 'founder@keynote.test');
    expect((await t.as.founder('PATCH', `/users/${me.id}`, { role: 'producer' })).body.code).toBe('cannot_change_self');
    expect((await t.as.founder('PATCH', `/users/${me.id}`, { isActive: false })).body.code).toBe('cannot_change_self');
  });
});
