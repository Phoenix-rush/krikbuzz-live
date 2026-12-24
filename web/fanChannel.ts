import type { ScoreView } from '../shared/cricket.js';
import type { FanFrame } from '../shared/fans.js';
type Update = FanFrame | { type: 'score'; matchId: string; data: ScoreView | null; status: string };
const listeners = new Set<(event: Update) => void>();
export function listenFans(fn: (event: Update) => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function dispatchFan(event: Update) {
  for (const fn of listeners) fn(event);
}
