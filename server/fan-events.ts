import type { Database } from './db.js';
import type { FanFrame } from '../shared/fans.js';

type Consumer = (frame: FanFrame) => void;
const subscribers = new WeakMap<Database, Set<Consumer>>();
export function subscribeFans(db: Database, send: Consumer) {
  const receivers = subscribers.get(db) ?? new Set<Consumer>();
  subscribers.set(db, receivers);
  receivers.add(send);
  return () => receivers.delete(send);
}
export function publishFans(db: Database, frame: FanFrame) {
  for (const send of subscribers.get(db) ?? []) {
    try {
      send(frame);
    } catch {
      console.warn('Fan update unavailable. Refresh on reconnect.');
    }
  }
}
