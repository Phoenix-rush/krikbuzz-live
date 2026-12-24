// Optional second hub. No authentication, simulation, moderation or API writes here.
import 'dotenv/config';
import { createServer } from 'node:http';
import { connectDatabase } from './db.js';
import { connectBridge } from './bridge.js';
import { attachRealtime } from './realtime.js';
const url = process.env.REDIS_URL;
const port = Number(process.env.KB_HUB_PORT || 4001);
if (!url || !process.env.DATABASE_URL || !Number.isSafeInteger(port) || port <= 0 || port > 65535)
  throw Error('Set REDIS_URL, DATABASE_URL and a valid KB_HUB_PORT.');
const db = connectDatabase(process.env.DATABASE_URL);
await db.$connect();
const bridge = connectBridge(db, url);
const server = createServer((req, res) => {
  if (req.url !== '/api/ready') {
    res.writeHead(404).end();
    return;
  }
  void db.$queryRaw`SELECT 1`
    .then(() => {
      const ready = bridge.ready();
      res.writeHead(ready ? 200 : 503, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
      });
      res.end(JSON.stringify({ status: ready ? 'ok' : 'waiting', received: bridge.received() }));
    })
    .catch(() => {
      res.writeHead(503).end();
    });
});
// With no bridge, refuse upgrades so the reverse proxy can use the primary.
// Active clients reconnect with their cursor. This avoids stale fan chat.
let detach: (() => void) | undefined;
const paused = (_: unknown, socket: import('node:stream').Duplex) => {
  socket.on('error', () => socket.destroy());
  socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
};
server.on('upgrade', paused);
function update() {
  if (!detach && bridge.ready()) {
    server.off('upgrade', paused);
    detach = attachRealtime(server, db);
  } else if (detach && !bridge.ready()) {
    detach();
    detach = undefined;
    server.on('upgrade', paused);
  }
}
const watch = setInterval(update, 250);
server.listen(port, '0.0.0.0', () => console.log('Read-only match hub listening on ' + port));
let closing = false;
async function stop() {
  if (closing) return;
  closing = true;
  clearInterval(watch);
  detach?.();
  bridge.close();
  setTimeout(() => process.exit(1), 10000).unref();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await db.$disconnect();
}
process.once('SIGINT', () => void stop());
process.once('SIGTERM', () => void stop());
