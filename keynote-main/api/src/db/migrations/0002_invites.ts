// Migration 2: invite links. The founder adds a person; the person sets their own password from a
// link that works once and expires (guide B5). Only a hash of the token is stored.
import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>) {
  await sql`ALTER TABLE users ADD COLUMN invite_token_hash CHAR(64) NULL UNIQUE, ADD COLUMN invite_expires_at DATETIME(6) NULL`.execute(db);
}

export async function down(db: Kysely<unknown>) {
  await sql`ALTER TABLE users DROP COLUMN invite_token_hash, DROP COLUMN invite_expires_at`.execute(db);
}
