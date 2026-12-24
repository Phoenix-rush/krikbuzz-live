import { lineFor, withLine } from './commentary.js';
import { settleOver } from './predictions.js';
import { notifyCommitted } from './committed.js';
import type { Database } from './db.js';
import {
  advance,
  initial,
  draw,
  type Outcome,
  type State,
  type BallEvent,
  type ScoreView,
} from '../shared/cricket.js';

function readState(value: unknown, seq: number): State {
  if (seq === 0 && value === null) return initial();
  if (!value || typeof value !== 'object' || !('batting' in value) || !('bowling' in value))
    throw new Error('Invalid saved scoreboard');
  return value as State;
}

// Only the automatic simulator observes the cadence gate.
// Tests can inject an outcome. HTTP request bodies never select the outcome.
export async function appendBall(
  db: Database,
  matchId: string,
  automatic: boolean,
  outcome?: Outcome,
): Promise<BallEvent | null> {
  const committed = await db.$transaction(
    async (tx) => {
      const [clock] = await tx.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS "now"`;
      if (!clock) throw new Error('No database clock');
      const now = clock.now;
      const due = new Date(now.getTime() - 2000);
      // A conditional UPDATE serializes writers on this match. A blocked automatic
      // writer rechecks the due condition once the preceding transaction commits.
      const claimed = await tx.match.updateMany({
        where: {
          id: matchId,
          ...(automatic ? { OR: [{ lastBallAt: null }, { lastBallAt: { lte: due } }] } : {}),
        },
        data: { seq: { increment: 1 }, lastBallAt: now },
      });
      if (claimed.count !== 1) return null;
      const m = await tx.match.findUniqueOrThrow({
        where: { id: matchId },
        select: { score: true, seq: true, oversPerSide: true },
      });
      const { state, ball } = advance(
        readState(m.score, m.seq - 1),
        outcome ?? draw(),
        m.oversPerSide,
      );
      const event: BallEvent = {
        type: 'ball',
        matchId,
        seq: m.seq,
        createdAt: now.toISOString(),
        ...ball,
      };
      Object.assign(event, lineFor(event));
      await tx.ball.create({
        data: {
          matchId,
          seq: m.seq,
          game: ball.game,
          innings: ball.innings,
          over: ball.over,
          createdAt: now,
          payload: event,
        },
      });
      await settleOver(tx, event);
      await tx.match.update({ where: { id: matchId }, data: { score: state } });
      return event;
    },
    { isolationLevel: 'ReadCommitted' },
  );
  if (committed) notifyCommitted(db, committed);
  return committed;
}

export async function readScore(db: Database, id: string): Promise<ScoreView | null> {
  const m = await db.match.findUnique({
    where: { id },
    select: { seq: true, score: true, lastBallAt: true },
  });
  if (!m) return null;
  // The upper bound prevents a later commit from leaking into an older snapshot.
  const rows = await db.ball.findMany({
    where: { matchId: id, seq: { lte: m.seq } },
    orderBy: { seq: 'desc' },
    select: { payload: true },
    take: 24,
  });
  return {
    seq: m.seq,
    state: readState(m.score, m.seq),
    lastBallAt: m.lastBallAt?.toISOString() ?? null,
    recent: rows.map((r) => withLine(r.payload as unknown as BallEvent)),
  };
}

// Freeze the upper bound, then stream batches so a long-lived match can be replayed
// without loading its entire history into server memory.
export async function* replay(db: Database, id: string, since: number, through: number) {
  let cursor = since;
  while (cursor < through) {
    const rows = await db.ball.findMany({
      where: { matchId: id, seq: { gt: cursor, lte: through } },
      orderBy: { seq: 'asc' },
      take: 500,
      select: { seq: true, payload: true },
    });
    if (!rows.length) throw new Error('Missing delivery batch');
    for (const row of rows) {
      if (row.seq !== cursor + 1) throw new Error('Non-contiguous delivery log');
      cursor = row.seq;
      yield withLine(row.payload as unknown as BallEvent);
    }
  }
}

export function startDemo(db: Database) {
  let pending: Promise<void> | undefined;
  let stopped = false;
  function tick() {
    if (stopped || pending) return;
    pending = appendBall(db, 'demo', true)
      .then(() => {})
      .catch((e: unknown) =>
        console.error('Demo tick failed', e instanceof Error ? e.name : 'error'),
      )
      .finally(() => {
        pending = undefined;
      });
  }
  const timer = setInterval(tick, 350);
  tick();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await pending;
  };
}
