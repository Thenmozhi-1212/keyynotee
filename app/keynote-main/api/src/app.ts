// The Keynote API: one program with clearly separated modules (a modular monolith, guide B1).
// Every path starts with /api/v1. The screen asks, the server decides.
import Fastify, { type FastifyServerOptions } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import type { Config } from './config';
import type { Db } from './db';
import { Hub } from './realtime/hub';
import { errorHandler } from './http/errors';
import { registerAuth } from './http/auth';
import { registerIdempotency } from './http/idempotency';
import { registerEvent } from './modules/event';
import { registerGuests } from './modules/guests';
import { registerDesk } from './modules/desk';
import { registerSeats } from './modules/seats';
import { registerTasks } from './modules/tasks';
import { registerPlan } from './modules/plan';
import { registerParking } from './modules/parking';
import { registerMessages } from './modules/messages';
import { registerOps } from './modules/ops';
import { registerUsers } from './modules/users';
import { registerPdf } from './modules/pdf';
import './http/context';

export async function buildApp(config: Config, db: Db, opts: FastifyServerOptions = {}) {
  const app = Fastify({
    // Never log phone numbers or tokens: only the method, the path pattern and the status.
    logger: opts.logger ?? { level: 'info', serializers: { req: (r) => ({ method: r.method, url: r.routeOptions?.url ?? r.url.split('?')[0] }) } },
    trustProxy: true,
    bodyLimit: 1_000_000,
    genReqId: () => crypto.randomUUID(),
  });
  app.decorate('db', db);
  app.decorate('config', config);
  app.decorate('hub', new Hub());
  app.decorateRequest('actor', null as never);
  app.setErrorHandler(errorHandler);
  app.addHook('onClose', async () => app.hub.close());

  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    referrerPolicy: { policy: 'no-referrer' },
    hsts: config.cookieSecure,
  });
  await app.register(rateLimit, { global: false });

  await app.register(
    async (api) => {
      registerAuth(api);
      registerIdempotency(api);
      registerEvent(api);
      registerGuests(api);
      registerDesk(api);
      registerSeats(api);
      registerTasks(api);
      registerPlan(api);
      registerParking(api);
      registerMessages(api);
      registerOps(api);
      registerUsers(api);
      registerPdf(api);
    },
    { prefix: '/api/v1' },
  );

  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ code: 'not_found', message: 'That address is not part of the Keynote API.' }));
  return app;
}
