import { Kysely, MysqlDialect, type Transaction } from 'kysely';
import { Migrator, type Migration, type MigrationProvider } from 'kysely/migration';
import { createPool } from 'mysql2';
import type { Database } from './schema';
import * as m0001 from './migrations/0001_init';
import * as m0002 from './migrations/0002_invites';

export type Db = Kysely<Database>;
export type Tx = Transaction<Database>;

export function createDb(url: string): Db {
  const pool = createPool({
    uri: url,
    timezone: 'Z', // every DATETIME is UTC
    dateStrings: ['DATE'], // event date stays 'YYYY-MM-DD', never shifted by a time zone
    charset: 'utf8mb4',
    connectionLimit: 20,
  });
  return new Kysely<Database>({ dialect: new MysqlDialect({ pool }) });
}

/** Migrations are listed here in order. Add a new file for every change; never edit an old one. */
const MIGRATIONS: Record<string, Migration> = {
  '0001_init': m0001,
  '0002_invites': m0002,
};

const provider: MigrationProvider = { getMigrations: async () => MIGRATIONS };

export async function migrateToLatest(db: Db) {
  const { error, results } = await new Migrator({ db, provider }).migrateToLatest();
  results?.forEach((r) => {
    if (r.status === 'Success') console.log(`migration ${r.migrationName} applied`);
    if (r.status === 'Error') console.error(`migration ${r.migrationName} failed`);
  });
  if (error) throw error;
}
