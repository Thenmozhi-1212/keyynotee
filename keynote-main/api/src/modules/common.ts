import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Tx } from '../db';
import { fail, parse } from '../http/errors';
import { verifyPassword } from '../lib/passwords';
import type { View } from './dto';

export const viewOf = (app: FastifyInstance, req: FastifyRequest): View => ({ role: req.actor.role, eventId: req.actor.eventId, passSecret: app.config.passSecret });

const idSchema = z.object({ id: z.string().min(1).max(64) });
export const idOf = (req: FastifyRequest) => parse(idSchema, req.params).id;

/**
 * Lock the event row for the rest of the transaction. Used as one lock for the seat map, pass
 * codes and group targets, so two desks can never pick the same free seat at the same moment.
 */
export async function lockEvent(tx: Tx, eventId: string) {
  await tx.selectFrom('events').select('id').where('id', '=', eventId).forUpdate().execute();
}

/** Founder-only actions ask for the password again before they run (guide B5). */
export async function confirmPassword(app: FastifyInstance, req: FastifyRequest, password: string | undefined) {
  if (!password) fail(403, 'password_required', 'Enter your password to confirm.');
  const u = await app.db.selectFrom('users').select('password_hash').where('id', '=', req.actor.userId).executeTakeFirstOrThrow();
  if (!(await verifyPassword(password, u.password_hash))) fail(403, 'wrong_password', 'That password is not right.');
}
