import { readEnv } from './env.js';
import { connectDatabase } from './db.js';
import { createApp } from './app.js';

const env = readEnv(process.env);
const db = connectDatabase(env.DATABASE_URL);
await db.$connect();
const app = createApp({ db, secret: env.JWT_SECRET, proxyHops: env.TRUST_PROXY_HOPS });
const server = app.listen(env.PORT, '0.0.0.0', () =>
  console.log('Krikbuzz listening on ' + env.PORT),
);
function stop() {
  server.close(async () => {
    await db.$disconnect();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
