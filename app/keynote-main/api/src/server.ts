import { loadConfig } from './config';
import { createDb, migrateToLatest } from './db';
import { buildApp } from './app';
import { FakeSender, runMessageWorkerOnce } from './modules/messages';
import { WhatsAppSender, whatsAppConfigFromEnv } from './lib/whatsapp';

const config = loadConfig();
const db = createDb(config.databaseUrl);
await migrateToLatest(db);
const app = await buildApp(config, db);

// Background job: send queued messages every few seconds (guide B7). WhatsApp when it is set up,
// otherwise the test sender, which only writes to the log.
const whatsApp = whatsAppConfigFromEnv();
const sender = whatsApp ? new WhatsAppSender(whatsApp) : new FakeSender();
app.log.info(whatsApp ? 'messages are sent by WhatsApp' : 'WHATSAPP_TOKEN is not set: messages go to the test sender and are not delivered');
const worker = setInterval(() => {
  runMessageWorkerOnce(db, sender).catch((err) => app.log.error({ err }, 'message worker failed'));
}, 5000);

const stop = async () => {
  clearInterval(worker);
  await app.close();
  await db.destroy();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

await app.listen({ port: config.port, host: '0.0.0.0' });
if (config.training) app.log.warn('TRAINING_MODE is on: sample-data tools and demo sign-ins are enabled. Never use this for the real event.');
