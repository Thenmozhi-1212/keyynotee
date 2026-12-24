// Test setup: a fresh copy of the sample event in a real MySQL test database (never the dev one).
import { sql } from 'kysely';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { createDb, migrateToLatest, type Db } from '../src/db';
import { seed } from '../src/db/seed';
import { DEMO_PASSWORD } from '../src/http/auth';
import type { Role } from '../src/db/schema';

export const TEST_DB_URL = process.env.TEST_DATABASE_URL ?? 'mysql://keynote:keynote-dev@localhost:3306/keynote_test';

export interface TestApp {
  app: FastifyInstance;
  db: Db;
  as: Record<Role, Client>;
  close: () => Promise<void>;
}

export interface Reply {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  headers: Record<string, unknown>;
}
export type Client = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown, headers?: Record<string, string>) => Promise<Reply>;

async function emptyDatabase(db: Db) {
  const tables = await sql<{ t: string }>`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()`.execute(db);
  await sql`SET FOREIGN_KEY_CHECKS = 0`.execute(db);
  for (const { t } of tables.rows) await sql.raw(`DROP TABLE \`${t}\``).execute(db);
  await sql`SET FOREIGN_KEY_CHECKS = 1`.execute(db);
}

export function clientFor(app: FastifyInstance, cookie = '', remoteAddress = '127.0.0.1'): Client {
  return async (method, path, body, headers = {}) => {
    const res = await app.inject({
      method,
      remoteAddress,
      url: `/api/v1${path}`,
      headers: { cookie, 'x-keynote-csrf': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
      payload: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let parsed: unknown = res.body;
    try {
      parsed = res.json();
    } catch {
      /* not JSON (CSV export) */
    }
    return { status: res.statusCode, body: parsed, headers: res.headers };
  };
}

/** Each sign-in may come from its own address, because sign-ins are limited to 5 a minute per address. */
export async function signIn(app: FastifyInstance, email: string, password = DEMO_PASSWORD, remoteAddress = '127.0.0.1') {
  const res = await app.inject({ method: 'POST', url: '/api/v1/auth/login', remoteAddress, headers: { 'x-keynote-csrf': '1', 'content-type': 'application/json' }, payload: { email, password } });
  if (res.statusCode !== 200) throw new Error(`sign-in failed for ${email}: ${res.body}`);
  const c = res.cookies.find((x) => x.name === 'keynote_session')!;
  return `keynote_session=${c.value}`;
}

export async function startTestApp(): Promise<TestApp> {
  const db = createDb(TEST_DB_URL);
  await emptyDatabase(db);
  await migrateToLatest(db);
  await seed(db, { demoUsers: true });
  const app = await buildApp({ databaseUrl: TEST_DB_URL, passSecret: 'test-secret-that-is-long-enough', port: 0, cookieSecure: false, training: true }, db, { logger: false });
  await app.ready();
  const roles: Role[] = ['founder', 'producer', 'desk', 'volunteer', 'vendor'];
  const as = {} as Record<Role, Client>;
  for (const [i, r] of roles.entries()) as[r] = clientFor(app, await signIn(app, `${r}@keynote.test`, DEMO_PASSWORD, `10.0.0.${i + 1}`));
  return {
    app,
    db,
    as,
    close: async () => {
      await app.close();
      await db.destroy();
    },
  };
}

/** A sample guest picked by a condition, read through the API as the founder. */
export async function findGuest(t: TestApp, pick: (g: any) => boolean) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const r = await t.as.founder('GET', '/guests');
  const g = r.body.find(pick);
  if (!g) throw new Error('no sample guest matches');
  return g;
}
