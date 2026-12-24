import type { Prisma } from './generated/client.js';
import type { Database } from './db.js';
import type { BallEvent } from '../shared/cricket.js';
import { nextWindow, buckets, pointsFor, type Bucket, type RankRow } from '../shared/fans.js';

const fields = {
  game: true,
  innings: true,
  over: true,
  bucket: true,
  points: true,
  runs: true,
  voided: true,
} as const;
type Tx = Prisma.TransactionClient;
type RequestPick = { innings: number; over: number; bucket: Bucket };

export async function lockPick(
  db: Database,
  matchId: string,
  userId: string,
  pick: RequestPick,
  expectedGame?: number,
) {
  return db.$transaction(
    async (tx) => {
      // A no-op increment takes the same Postgres row lock as appendBall. The
      // latest seq is authoritative only after the previous writer has committed.
      const acquired = await tx.match.updateMany({
        where: { id: matchId },
        data: { seq: { increment: 0 } },
      });
      if (!acquired.count) return { status: 404, error: 'Match not found.' } as const;
      const match = await tx.match.findUniqueOrThrow({
        where: { id: matchId },
        select: { seq: true, oversPerSide: true },
      });
      const row = match.seq
        ? await tx.ball.findUniqueOrThrow({
            where: { matchId_seq: { matchId, seq: match.seq } },
            select: { payload: true },
          })
        : null;
      const target = nextWindow(
        row?.payload as unknown as BallEvent | undefined,
        match.oversPerSide,
      );
      if (
        !target ||
        target.innings !== pick.innings ||
        target.over !== pick.over ||
        (expectedGame !== undefined && expectedGame !== target.game)
      )
        return {
          status: 409,
          error: 'That over is closed. Check the next open over.',
          target,
        } as const;
      const key = { matchId, userId, ...target };
      const exists = await tx.prediction.findUnique({
        where: { matchId_game_innings_over_userId: key },
        select: { id: true },
      });
      if (exists)
        return { status: 409, error: 'You already picked for this over.', target } as const;
      const prediction = await tx.prediction.create({
        data: { ...key, bucket: pick.bucket },
        select: fields,
      });
      return { status: 201, prediction } as const;
    },
    { isolationLevel: 'ReadCommitted' },
  );
}

// Called in the delivery transaction, after the final Ball is inserted.
// No remote requests here. Null points make settlement idempotent.
export async function settleOver(tx: Tx, event: BallEvent) {
  if (!event.overEnded && event.phase === 'playing') return;
  const { matchId, game, innings, over } = event;
  const key = { matchId, game, innings, over };
  const pending = { ...key, points: null, voided: false };
  const any = await tx.prediction.findFirst({ where: pending, select: { id: true } });
  if (any) {
    const rows = await tx.ball.findMany({ where: key, select: { payload: true } });
    const runs = rows.reduce((sum, b) => sum + (b.payload as unknown as BallEvent).runs, 0);
    for (const bucket of buckets) {
      await tx.prediction.updateMany({
        where: { ...pending, bucket },
        data: { runs, points: pointsFor(bucket, runs) },
      });
    }
  }
  // An early chase or all-out can make a pre-selected next over impossible.
  if (event.phase !== 'playing') {
    await tx.prediction.updateMany({
      where: { matchId, game, innings, over: { gt: over }, points: null, voided: false },
      data: { voided: true },
    });
  }
}

export async function myPicks(db: Database, matchId: string, userId: string) {
  return db.prediction.findMany({
    where: { matchId, userId },
    select: fields,
    orderBy: [{ game: 'desc' }, { innings: 'desc' }, { over: 'desc' }],
    take: 5,
  });
}

export async function standings(db: Database, matchId: string): Promise<RankRow[]> {
  const totals = await db.prediction.groupBy({
    by: ['userId'],
    where: { matchId, voided: false, points: { not: null } },
    _sum: { points: true },
    _count: { _all: true },
    orderBy: [{ _sum: { points: 'desc' } }, { userId: 'asc' }],
    take: 100,
  });
  if (!totals.length) return [];
  const users = await db.user.findMany({
    where: { id: { in: totals.map((t) => t.userId) } },
    select: { id: true, name: true },
  });
  const names = new Map(users.map((u) => [u.id, u.name]));
  let rank = 0;
  return totals.map((t, i) => {
    if (i === 0 || t._sum.points !== totals[i - 1]?._sum.points) rank = i + 1;
    return {
      userId: t.userId,
      name: names.get(t.userId) ?? 'Fan',
      rank,
      points: t._sum.points ?? 0,
      predictions: t._count._all,
    };
  });
}
