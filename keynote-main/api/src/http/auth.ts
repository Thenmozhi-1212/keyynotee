// Sign-in, sessions and the role policy on every endpoint (guide B5).
// The session lives in a secure cookie (HttpOnly, SameSite=Lax) that expires 12 hours after sign-in.
// Five wrong passwords lock the account for 15 minutes. There is no public sign-up.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { fail, parse } from './errors';
import type { Actor } from './context';
import { verifyPassword } from '../lib/passwords';
import { audit } from '../lib/log';
import { inTx } from '../db/tx';
import { fmtTime } from '@keynote/shared/dates';

export const SESSION_COOKIE = 'keynote_session';
const SESSION_HOURS = 12;
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
/** Sent by our own screens on every change. A page on another site cannot add it, so this blocks CSRF. */
export const CSRF_HEADER = 'x-keynote-csrf';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

async function actorFromCookie(app: FastifyInstance, req: FastifyRequest): Promise<Actor> {
  const token = req.cookies[SESSION_COOKIE];
  if (!token) fail(401, 'not_signed_in', 'Please sign in.');
  const row = await app.db
    .selectFrom('sessions as s')
    .innerJoin('users as u', 'u.id', 's.user_id')
    .select(['s.id as sessionId', 's.role as sessionRole', 's.expires_at', 'u.id', 'u.name', 'u.role', 'u.event_id', 'u.team_member_id', 'u.is_active'])
    .where('s.token_hash', '=', sha256(token))
    .executeTakeFirst();
  if (!row || row.expires_at < new Date() || !row.is_active) fail(401, 'not_signed_in', 'Your session has ended. Please sign in again.');
  // Sign people out at once if their role changes.
  if (row.sessionRole !== row.role) {
    await app.db.deleteFrom('sessions').where('id', '=', row.sessionId).execute();
    fail(401, 'role_changed', 'Your role has changed. Please sign in again.');
  }
  return { userId: row.id, name: row.name, role: row.role, eventId: row.event_id, teamMemberId: row.team_member_id, ip: req.ip };
}

export function registerAuth(app: FastifyInstance) {
  // Guard: every route must declare who may call it, so no endpoint is open by accident.
  app.addHook('onRoute', (r) => {
    if (!r.config?.public && !r.config?.roles?.length) throw new Error(`Route ${r.method} ${r.url} has no roles policy`);
  });

  app.addHook('onRequest', async (req) => {
    const cfg = req.routeOptions.config;
    if (UNSAFE.has(req.method) && req.headers[CSRF_HEADER] !== '1') fail(403, 'csrf', 'This request did not come from the Keynote app. Refresh the page and try again.');
    if (cfg.public) return;
    req.actor = await actorFromCookie(app, req);
    if (!cfg.roles!.includes(req.actor.role)) fail(403, 'forbidden', 'You do not have access to do that.');
  });

  const loginBody = z.object({ email: z.string().trim().toLowerCase().email('Enter your email address'), password: z.string().min(1, 'Enter your password') });

  app.post('/auth/login', { config: { public: true, rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { email, password } = parse(loginBody, req.body);
    const user = await app.db.selectFrom('users').selectAll().where('email', '=', email).executeTakeFirst();
    const wrong: () => never = () => fail(401, 'bad_login', 'That email and password do not match.');
    if (!user || !user.is_active) wrong();
    const now = new Date();
    if (user.locked_until && user.locked_until > now) {
      fail(429, 'account_locked', `Too many wrong passwords. Try again after ${fmtTime(user.locked_until.toISOString())}.`);
    }
    if (!(await verifyPassword(password, user.password_hash))) {
      const failed = user.failed_logins + 1;
      const lock = failed >= MAX_FAILED;
      await app.db
        .updateTable('users')
        .set({ failed_logins: lock ? 0 : failed, locked_until: lock ? new Date(now.getTime() + LOCK_MINUTES * 60_000) : null })
        .where('id', '=', user.id)
        .execute();
      if (lock) fail(429, 'account_locked', `Too many wrong passwords. The account is locked for ${LOCK_MINUTES} minutes.`);
      wrong();
    }
    const token = randomBytes(32).toString('base64url');
    const expires = new Date(now.getTime() + SESSION_HOURS * 3600_000);
    const actor: Actor = { userId: user.id, name: user.name, role: user.role, eventId: user.event_id, teamMemberId: user.team_member_id, ip: req.ip };
    await inTx(app.db, async (tx) => {
      await tx.updateTable('users').set({ failed_logins: 0, locked_until: null }).where('id', '=', user.id).execute();
      await tx.insertInto('sessions').values({ id: randomUUID(), token_hash: sha256(token), user_id: user.id, role: user.role, expires_at: expires }).execute();
      await audit(tx, actor, 'login', 'users', user.id, undefined, undefined);
    });
    reply.setCookie(SESSION_COOKIE, token, { path: '/', httpOnly: true, secure: app.config.cookieSecure, sameSite: 'lax', expires });
    return { user: { id: user.id, name: user.name, email: user.email, role: user.role, teamMemberId: user.team_member_id }, training: app.config.training };
  });

  app.post('/auth/logout', { config: { public: true } }, async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await app.db.deleteFrom('sessions').where('token_hash', '=', sha256(token)).execute();
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  // GET /auth/me — who is signed in. Answers { user: null } rather than 401, so asking is never an error.
  app.get('/auth/me', { config: { public: true } }, async (req) => {
    const actor = await actorFromCookie(app, req).catch(() => null);
    if (!actor) return { user: null, training: app.config.training };
    const u = await app.db.selectFrom('users').select(['id', 'name', 'email', 'role', 'team_member_id']).where('id', '=', actor.userId).executeTakeFirstOrThrow();
    return { user: { id: u.id, name: u.name, email: u.email, role: u.role, teamMemberId: u.team_member_id }, training: app.config.training };
  });

  // Training mode only: the sample sign-ins, so reviewers can try each role.
  app.get('/auth/demo-accounts', { config: { public: true } }, async () => {
    if (!app.config.training) return { accounts: [] };
    const users = await app.db.selectFrom('users').select(['email', 'role', 'name']).where('email', 'like', '%@keynote.test').orderBy('email').execute();
    return { accounts: users, password: DEMO_PASSWORD };
  });
}

/** The password of the sample accounts made by the seed in training mode. Never used for real people. */
export const DEMO_PASSWORD = 'keynote-demo-2026';
