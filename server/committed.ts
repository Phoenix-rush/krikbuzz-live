import type { BallEvent } from '../shared/cricket.js';
import type { Database } from './db.js';

type Listener = (ball: BallEvent) => void;
const subscriptions = new WeakMap<Database, Set<Listener>>();

export function onCommit(db: Database, receive: Listener) {
  const listeners = subscriptions.get(db) ?? new Set<Listener>();
  subscriptions.set(db, listeners);
  listeners.add(receive);
  return () => listeners.delete(receive);
}

// This is a latency optimization. The durable source of truth is the ordered Ball table.
export function notifyCommitted(db: Database, ball: BallEvent) {
  for (const listener of subscriptions.get(db) ?? []) {
    try {
      listener(ball);
    } catch {
      console.error('Ball notification failed. The feed will recover from PostgreSQL.');
    }
  }
}
