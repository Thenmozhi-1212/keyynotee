// What every request and route can reach: the database, settings, the live-update hub, and the signed-in person.
import type { Db } from '../db';
import type { Role } from '../db/schema';
import type { Config } from '../config';
import type { Hub } from '../realtime/hub';

export interface Actor {
  userId: string;
  name: string;
  role: Role;
  eventId: string;
  teamMemberId: string | null;
  ip: string;
}

declare module 'fastify' {
  interface FastifyInstance {
    db: Db;
    config: Config;
    hub: Hub;
  }
  interface FastifyRequest {
    actor: Actor;
  }
  interface FastifyContextConfig {
    /** Who may call this endpoint. Every route must say, unless it is public. */
    roles?: Role[];
    public?: boolean;
  }
}
