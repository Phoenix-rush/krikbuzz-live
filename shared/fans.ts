import type { BallEvent } from './cricket.js';
export const buckets = ['0-5', '6-10', '11+'] as const;
export type Bucket = (typeof buckets)[number];
export type WindowKey = { game: number; innings: number; over: number };
export type PickRow = WindowKey & {
  bucket: Bucket;
  points: number | null;
  runs: number | null;
  voided: boolean;
};
export type RankRow = {
  userId: string;
  name: string;
  points: number;
  rank: number;
  predictions: number;
};
export type FanPost = { id: number; name: string; text: string; createdAt: string; userId: string };
export type FanFrame = { matchId: string } & (
  { type: 'chat'; message: FanPost } | { type: 'leaderboard'; seq: number; leaderboard: RankRow[] }
);

// Over numbers in the API are one-based. A wide starts the over even if the
// count of legal balls is unchanged, so the last delivery defines the window.
export function nextWindow(
  last: Pick<BallEvent, 'game' | 'innings' | 'over' | 'phase'> | undefined,
  limit: number,
): WindowKey | null {
  if (!last) return { game: 1, innings: 1, over: 1 };
  const { game, innings, over, phase } = last;
  if (phase === 'complete') return { game: game + 1, innings: 1, over: 1 };
  if (phase === 'interval' || (over === limit && innings === 1))
    return { game, innings: 2, over: 1 };
  if (over >= limit) return null;
  return { game, innings, over: over + 1 };
}
export function sameWindow(a: WindowKey, b: WindowKey) {
  return a.game === b.game && a.innings === b.innings && a.over === b.over;
}
export function pointsFor(bucket: Bucket, runs: number) {
  const actual = runs < 6 ? 0 : runs < 11 ? 1 : 2;
  const distance = Math.abs(buckets.indexOf(bucket) - actual);
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}
