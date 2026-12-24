import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { buckets, type FanPost } from '../shared/fans.js';
import type { Database } from './db.js';
import { lockPick, myPicks, standings } from './predictions.js';
import { createModerator } from './moderation.js';
import { publishFans } from './fan-events.js';

const ballot = z
  .object({
    innings: z.number().int().min(1).max(2),
    over: z.number().int().positive().max(2147483647),
    bucket: z.enum(buckets),
  })
  .strict();
const entry = z
  .object({
    text: z
      .string()
      .trim()
      .min(1)
      .max(280)
      .refine(
        (s) => !/\p{Cc}|[\u202a-\u202e\u2066-\u2069]/u.test(s) && /[^\s\p{Cf}\p{Mn}]/u.test(s),
      ),
  })
  .strict();
const selectPost = {
  id: true,
  text: true,
  userId: true,
  createdAt: true,
  user: { select: { name: true } },
} as const;
function formatPost(p: {
  id: number;
  text: string;
  userId: string;
  createdAt: Date;
  user: { name: string };
}): FanPost {
  return {
    id: p.id,
    userId: p.userId,
    text: p.text,
    name: p.user.name,
    createdAt: p.createdAt.toISOString(),
  };
}

async function saveMessage(db: Database, matchId: string, userId: string, text: string) {
  return db.$transaction(
    async (tx) => {
      // Per-user transaction lock works across tabs, restarts and simultaneous
      // requests. No database lock is held during model inference.
      await tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(hashtextextended(${userId}::text, 0))`;
      const [clock] = await tx.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS "now"`;
      if (!clock) throw Error('Database clock unavailable');
      const now = clock.now;
      const recent = await tx.chatMessage.findMany({
        where: { userId, createdAt: { gt: new Date(now.getTime() - 10000) } },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: { createdAt: true },
      });
      if (recent[4]) {
        return {
          retry: Math.max(
            1,
            Math.ceil((recent[4].createdAt.getTime() + 10000 - now.getTime()) / 1000),
          ),
        } as const;
      }
      const message = await tx.chatMessage.create({
        data: { matchId, userId, text, createdAt: now },
        select: selectPost,
      });
      return { message: formatPost(message) } as const;
    },
    { isolationLevel: 'ReadCommitted' },
  );
}

export function fanRoutes(db: Database, requireUser: RequestHandler) {
  const routes = Router();
  const gemini =
    process.env.KB_MODERATION === 'gemini' && !process.env.VITEST
      ? process.env.GEMINI_API_KEY?.trim()
      : undefined;
  const moderate = createModerator(gemini);
  const find = (id: string) => db.match.findUnique({ where: { id }, select: { seq: true } });

  routes.post('/:id/predictions', requireUser, async (req, res) => {
    const parsed = ballot.safeParse(req.body);
    const game = req.get('X-Match-Game');
    if (
      !parsed.success ||
      (game !== undefined && (!/^[1-9]\d*$/.test(game) || !Number.isSafeInteger(Number(game))))
    )
      return res.status(400).json({ error: 'Choose innings, over and a valid runs bucket.' });
    const result = await lockPick(
      db,
      String(req.params.id),
      res.locals.user.id,
      parsed.data,
      game ? Number(game) : undefined,
    );
    const { status, ...body } = result;
    return res.status(status).json(body);
  });
  routes.get('/:id/predictions', requireUser, async (req, res) => {
    const id = String(req.params.id);
    if (!(await find(id))) return res.status(404).json({ error: 'Match not found.' });
    return res.json({ predictions: await myPicks(db, id, res.locals.user.id) });
  });
  routes.get('/:id/leaderboard', async (req, res) => {
    const id = req.params.id;
    const match = await find(id);
    if (!match) return res.status(404).json({ error: 'Match not found.' });
    return res.json({ seq: match.seq, leaderboard: await standings(db, id) });
  });
  routes.get('/:id/chat', async (req, res) => {
    const id = req.params.id;
    if (!(await find(id))) return res.status(404).json({ error: 'Match not found.' });
    const rows = await db.chatMessage.findMany({
      where: { matchId: id },
      select: selectPost,
      orderBy: { id: 'desc' },
      take: 50,
    });
    return res.json({
      messages: rows.reverse().map(formatPost),
      moderation: gemini ? 'gemini' : 'local',
    });
  });
  routes.post('/:id/chat', requireUser, async (req, res) => {
    const parsed = entry.safeParse(req.body);
    if (!parsed.success)
      return res.status(400).json({ error: 'Enter a message of 1–280 characters.' });
    const matchId = String(req.params.id);
    if (!(await find(matchId))) return res.status(404).json({ error: 'Match not found.' });
    const verdict = await moderate(parsed.data.text);
    if (verdict.block)
      return res
        .status(422)
        .json({ error: 'Personal abuse is not allowed. Keep it about the match.' });
    const result = await saveMessage(db, matchId, res.locals.user.id, parsed.data.text);
    if (result.retry !== undefined) {
      res.set('Retry-After', String(result.retry));
      return res
        .status(429)
        .json({ error: 'Five messages in ten seconds. Try again in ' + result.retry + 's.' });
    }
    publishFans(db, { type: 'chat', matchId, message: result.message });
    return res.status(201).json({ message: result.message });
  });
  return routes;
}
