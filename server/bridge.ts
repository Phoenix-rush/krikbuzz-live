import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import type { Database } from './db.js';
import { onCommit, notifyCommitted } from './committed.js';
import { publishFans, subscribeFans } from './fan-events.js';
import type { BallEvent } from '../shared/cricket.js';
import type { FanFrame } from '../shared/fans.js';

type Envelope = { sender: string; event: BallEvent | FanFrame };
const replicas = new WeakSet<object>();
export const isReplica = (value: object) => replicas.has(value);
// Use a separate Redis connection for subscriber mode. Ball recovery is always
// backed by the database, including when Redis is unavailable mid-stream.
export function connectBridge(db: Database, url: string, channel = 'krikbuzz:v1') {
  const sender = randomUUID();
  const publisher = new Redis(url, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 4000,
  });
  const subscriber = new Redis(url, { maxRetriesPerRequest: 1, connectTimeout: 4000 });
  let closed = false,
    subscribed = false,
    received = 0;
  publisher.on('error', () => {});
  subscriber.on('error', () => {});
  subscriber.on('close', () => {
    subscribed = false;
  });
  subscriber.on('ready', () => {
    if (!closed)
      void subscriber
        .subscribe(channel)
        .then(() => {
          subscribed = true;
        })
        .catch(() => {
          subscribed = false;
        });
  });
  subscriber.on('message', (topic, data) => {
    if (closed || topic !== channel) return;
    try {
      const { sender: origin, event } = JSON.parse(data) as Envelope;
      if (!origin || origin === sender || !event || typeof event.matchId !== 'string') return;
      // Only project instances may publish to this private Redis channel.
      replicas.add(event);
      if (event.type === 'ball' && Number.isSafeInteger(event.seq) && event.seq > 0)
        notifyCommitted(db, event);
      else if (event.type === 'chat') publishFans(db, event);
      else return;
      received++;
    } catch {
      /* Ignore malformed broker messages. */
    }
  });
  function relay(event: Envelope['event']) {
    if (!closed && !replicas.has(event) && publisher.status === 'ready') {
      void publisher.publish(channel, JSON.stringify({ sender, event })).catch(() => {});
    }
  }
  const a = onCommit(db, relay),
    b = subscribeFans(db, relay);
  return {
    ready: () => subscribed && publisher.status === 'ready',
    received: () => received,
    close: () => {
      closed = true;
      a();
      b();
      subscriber.disconnect();
      publisher.disconnect();
    },
  };
}
