// User administration (founder only) and invite links. There is no public sign-up: the founder adds
// a person and sends them a link; the link lets them set a password once, within 3 days.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Role } from '../db/schema';
import { inTx, isDuplicate } from '../db/tx';
import { fail, notFound, parse } from '../http/errors';
import { FOUNDER } from '../http/roles';
import { audit } from '../lib/log';
import { hashPassword, MIN_PASSWORD_LENGTH } from '../lib/passwords';
import { idOf } from './common';

const INVITE_DAYS = 3;
const ROLE = z.enum(['founder', 'producer', 'desk', 'volunteer', 'vendor']);
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

function newInvite() {
  const token = randomBytes(24).toString('base64url');
  return { token, hash: sha256(token), expires: new Date(Date.now() + INVITE_DAYS * 86_400_000) };
}

export function registerUsers(app: FastifyInstance) {
  const list = async (eventId: string) =>
    (
      await app.db
        .selectFrom('users as u')
        .leftJoin('team_members as t', 't.id', 'u.team_member_id')
        .select(['u.id', 'u.email', 'u.name', 'u.role', 'u.team_member_id', 't.name as teamName', 'u.is_active', 'u.locked_until', 'u.invite_expires_at', 'u.password_hash'])
        .where('u.event_id', '=', eventId)
        .orderBy('u.name')
        .execute()
    ).map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      teamMemberId: u.team_member_id,
      teamMemberName: u.teamName,
      isActive: !!u.is_active,
      locked: !!u.locked_until && u.locked_until > new Date(),
      // waiting for the person to open their invite link
      invitePending: !u.password_hash && !!u.invite_expires_at,
      inviteExpired: !u.password_hash && !!u.invite_expires_at && u.invite_expires_at < new Date(),
    }));

  app.get('/users', { config: { roles: FOUNDER } }, async (req) => list(req.actor.eventId));

  const checkMember = async (eventId: string, teamMemberId: string | null | undefined) => {
    if (!teamMemberId) return;
    const t = await app.db.selectFrom('team_members').select('id').where('id', '=', teamMemberId).where('event_id', '=', eventId).executeTakeFirst();
    if (!t) fail(422, 'invalid_team_member', 'Choose a person from the team list.');
  };

  // POST /users — add a person. The answer carries their invite link (shown once; send it to them).
  const newUser = z.object({
    email: z.string().trim().toLowerCase().email('Enter an email address'),
    name: z.string().trim().min(1, 'Enter a name').max(120),
    role: ROLE,
    teamMemberId: z.string().nullable().optional(),
  });
  app.post('/users', { config: { roles: FOUNDER } }, async (req, reply) => {
    const u = parse(newUser, req.body);
    await checkMember(req.actor.eventId, u.teamMemberId);
    const inv = newInvite();
    const id = randomUUID();
    try {
      await inTx(app.db, async (tx) => {
        await tx
          .insertInto('users')
          .values({ id, event_id: req.actor.eventId, email: u.email, name: u.name, password_hash: '', role: u.role, team_member_id: u.teamMemberId ?? null, is_active: true, locked_until: null, invite_token_hash: inv.hash, invite_expires_at: inv.expires })
          .execute();
        await audit(tx, req.actor, 'user.create', 'users', id, undefined, { email: u.email, name: u.name, role: u.role });
      });
    } catch (e) {
      if (isDuplicate(e)) fail(409, 'email_taken', 'Someone already signs in with that email.');
      throw e;
    }
    reply.code(201);
    return { user: (await list(req.actor.eventId)).find((x) => x.id === id), invitePath: `/invite/${inv.token}`, expiresAt: inv.expires.toISOString() };
  });

  // PATCH /users/{id} — role, name, team link, active. A role change signs the person out at once.
  const patch = z.object({ name: z.string().trim().min(1).max(120).optional(), role: ROLE.optional(), teamMemberId: z.string().nullable().optional(), isActive: z.boolean().optional() });
  app.patch('/users/:id', { config: { roles: FOUNDER } }, async (req) => {
    const id = idOf(req);
    const p = parse(patch, req.body);
    if (id === req.actor.userId && ((p.role && p.role !== 'founder') || p.isActive === false)) fail(409, 'cannot_change_self', 'You cannot remove your own founder access. Ask another founder.');
    await checkMember(req.actor.eventId, p.teamMemberId);
    await inTx(app.db, async (tx) => {
      const before = await tx.selectFrom('users').select(['name', 'role', 'team_member_id', 'is_active']).where('id', '=', id).where('event_id', '=', req.actor.eventId).forUpdate().executeTakeFirst();
      if (!before) notFound('user_not_found', 'That person cannot sign in here.');
      const set = { name: p.name, role: p.role as Role | undefined, team_member_id: p.teamMemberId, is_active: p.isActive };
      await tx.updateTable('users').set((eb) => ({ ...set, row_version: eb('row_version', '+', 1) })).where('id', '=', id).execute();
      if (p.isActive === false || (p.role && p.role !== before.role)) await tx.deleteFrom('sessions').where('user_id', '=', id).execute();
      await audit(tx, req.actor, 'user.update', 'users', id, before, p);
    });
    return (await list(req.actor.eventId)).find((x) => x.id === id);
  });

  // POST /users/{id}/invite — a new link (forgotten password or expired invite). The old password stops working.
  app.post('/users/:id/invite', { config: { roles: FOUNDER } }, async (req) => {
    const id = idOf(req);
    if (id === req.actor.userId) fail(409, 'cannot_change_self', 'Change your own password from a new link made by another founder.');
    const inv = newInvite();
    await inTx(app.db, async (tx) => {
      const r = await tx
        .updateTable('users')
        .set({ password_hash: '', invite_token_hash: inv.hash, invite_expires_at: inv.expires, failed_logins: 0, locked_until: null })
        .where('id', '=', id)
        .where('event_id', '=', req.actor.eventId)
        .executeTakeFirst();
      if (!Number(r.numUpdatedRows)) notFound('user_not_found', 'That person cannot sign in here.');
      await tx.deleteFrom('sessions').where('user_id', '=', id).execute();
      await audit(tx, req.actor, 'user.invite', 'users', id, undefined, undefined);
    });
    return { invitePath: `/invite/${inv.token}`, expiresAt: inv.expires.toISOString() };
  });

  /* ---------- the invite link (public, rate-limited) ---------- */

  const findInvite = async (token: string) => {
    const u = await app.db.selectFrom('users').select(['id', 'name', 'email', 'event_id', 'invite_expires_at', 'is_active']).where('invite_token_hash', '=', sha256(token)).executeTakeFirst();
    if (!u || !u.is_active || !u.invite_expires_at || u.invite_expires_at < new Date()) fail(404, 'invite_invalid', 'This link has expired or was already used. Ask the founder for a new one.');
    return u;
  };

  app.get('/auth/invite/:token', { config: { public: true, rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const { token } = parse(z.object({ token: z.string().min(10).max(100) }), req.params);
    const u = await findInvite(token);
    return { name: u.name, email: u.email };
  });

  app.post('/auth/invite/:token', { config: { public: true, rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const { token } = parse(z.object({ token: z.string().min(10).max(100) }), req.params);
    const { password } = parse(z.object({ password: z.string().min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters`).max(200) }), req.body);
    const u = await findInvite(token);
    const hash = await hashPassword(password);
    await inTx(app.db, async (tx) => {
      await tx.updateTable('users').set({ password_hash: hash, invite_token_hash: null, invite_expires_at: null, failed_logins: 0, locked_until: null }).where('id', '=', u.id).execute();
      await audit(tx, { userId: u.id, name: u.name, role: 'volunteer', eventId: u.event_id, teamMemberId: null, ip: req.ip }, 'user.password_set', 'users', u.id, undefined, undefined);
    });
    return { email: u.email };
  });
}
