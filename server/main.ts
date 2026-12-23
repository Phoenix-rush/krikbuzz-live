import { attachRealtime } from './realtime.js';
import { readEnv } from './env.js';
import { connectDatabase } from './db.js';
import { createApp } from './app.js';
import { startDemo } from './deliveries.js';

const env = readEnv(process.env);
const db = connectDatabase(env.DATABASE_URL);
await db.$connect();
const fixture = await db.match.findUnique({ where: { id: 'demo' }, select: { id: true } });
if (!fixture) throw new Error('Missing demo. Run the committed migrations.');
const app = createApp({ db, secret: env.JWT_SECRET, proxyHops: env.TRUST_PROXY_HOPS });
const server = app.listen(env.PORT, '0.0.0.0', () =>
  console.log('Krikbuzz listening on ' + env.PORT),
);
const stopRealtime = attachRealtime(server, db);
const stopDemo = startDemo(db);
let closing = false;
async function stop() {
  if (closing) return;
  closing = true;
  stopRealtime();
  setTimeout(() => process.exit(1), 10000).unref();
  const drained = new Promise<void>((resolve) => server.close(() => resolve()));
  await Promise.all([drained, stopDemo()]);
  await db.$disconnect();
}
process.once('SIGTERM', () => void stop());
process.once('SIGINT', () => void stop());
