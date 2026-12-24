// Command-line jobs: npm run db:migrate, npm run db:seed, npm run user:create.
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { loadConfig } from './config';
import { createDb, migrateToLatest } from './db';
import { seed } from './db/seed';
import { hashPassword, MIN_PASSWORD_LENGTH } from './lib/passwords';
import type { Role } from './db/schema';

const ROLES: Role[] = ['founder', 'producer', 'desk', 'volunteer', 'vendor'];
const [cmd, ...args] = process.argv.slice(2);
const config = loadConfig();
const db = createDb(config.databaseUrl);

try {
  if (cmd === 'migrate') {
    await migrateToLatest(db);
    console.log('Database is up to date.');
  } else if (cmd === 'seed') {
    await migrateToLatest(db);
    const made = await seed(db, { demoUsers: config.training });
    console.log(made ? `Sample event created${config.training ? ' with demo sign-ins (see the login page)' : ''}.` : 'The database already has an event; nothing changed.');
  } else if (cmd === 'create-user') {
    // There is no public sign-up: people are added here (and later from Setup).
    const [email, role, ...nameParts] = args;
    if (!email || !ROLES.includes(role as Role) || !nameParts.length) {
      throw new Error(`Usage: npm run user:create -- <email> <${ROLES.join('|')}> <full name>`);
    }
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const password = await rl.question(`Password for ${email} (at least ${MIN_PASSWORD_LENGTH} characters): `);
    rl.close();
    if (password.length < MIN_PASSWORD_LENGTH) throw new Error(`The password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
    const ev = await db.selectFrom('events').select('id').executeTakeFirst();
    if (!ev) throw new Error('No event yet. Run npm run db:seed first.');
    await db
      .insertInto('users')
      .values({ id: randomUUID(), event_id: ev.id, email: email.toLowerCase(), name: nameParts.join(' '), password_hash: await hashPassword(password), role: role as Role, team_member_id: null, is_active: true, locked_until: null })
      .execute();
    console.log(`User ${email} created as ${role}.`);
  } else {
    throw new Error('Commands: migrate, seed, create-user');
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
