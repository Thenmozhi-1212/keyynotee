// Every change from the event-day screens may carry an Idempotency-Key header: a random id the
// screen makes once per action. If the same key arrives twice (a retry, or the offline queue
// sending again), the server returns the first answer and does nothing again (guide B3, B6).
import type { FastifyInstance } from 'fastify';
import { fail } from './errors';

export const IDEMPOTENCY_HEADER = 'idempotency-key';
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const keyOf = (h: string | string[] | undefined) => (typeof h === 'string' ? h : undefined);

export function registerIdempotency(app: FastifyInstance) {
  app.addHook('preHandler', async (req, reply) => {
    const key = keyOf(req.headers[IDEMPOTENCY_HEADER]);
    if (!key || !UNSAFE.has(req.method) || !req.actor) return;
    if (key.length > 80 || !/^[\w-]+$/.test(key)) fail(400, 'bad_idempotency_key', 'The Idempotency-Key header must be up to 80 letters, digits, - or _.');
    const done = await app.db
      .selectFrom('processed_operations')
      .select(['status_code', 'result_json', 'user_id'])
      .where('client_operation_id', '=', key)
      .executeTakeFirst();
    if (!done) return;
    if (done.user_id !== req.actor.userId) fail(409, 'idempotency_key_reused', 'That operation id was already used by someone else.');
    const body = typeof done.result_json === 'string' ? done.result_json : JSON.stringify(done.result_json);
    return reply.code(done.status_code).header('idempotent-replay', 'true').type('application/json').send(body);
  });

  app.addHook('onSend', async (req, reply, payload) => {
    const key = keyOf(req.headers[IDEMPOTENCY_HEADER]);
    if (!key || !UNSAFE.has(req.method) || !req.actor || reply.getHeader('idempotent-replay')) return payload;
    // Remember the answer to a finished action. A server error is not remembered, so it can be retried.
    if (reply.statusCode >= 500 || typeof payload !== 'string') return payload;
    await app.db
      .insertInto('processed_operations')
      .ignore()
      .values({ client_operation_id: key, user_id: req.actor.userId, status_code: reply.statusCode, result_json: payload })
      .execute();
    return payload;
  });
}
