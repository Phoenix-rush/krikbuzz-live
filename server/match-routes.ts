import { Router, type RequestHandler } from 'express';
import { once } from 'node:events';
import type { Database } from './db.js';
import { appendBall, readScore, replay } from './deliveries.js';

export function matchRoutes(
  db: Database,
  requireUser: RequestHandler,
  requireAdmin: RequestHandler,
) {
  const routes = Router();
  routes.get('/:id/score', async (req, res) => {
    const snapshot = await readScore(db, req.params.id);
    if (!snapshot) return res.status(404).json({ error: 'Match not found.' });
    return res.json(snapshot);
  });
  routes.get('/:id/balls', async (req, res) => {
    const raw = req.query.since ?? '0';
    if (typeof raw !== 'string' || !/^[0-9]+$/.test(raw) || !Number.isSafeInteger(Number(raw)))
      return res.status(400).json({ error: 'since must be a non-negative integer.' });
    const id = req.params.id;
    const match = await db.match.findUnique({ where: { id }, select: { seq: true } });
    if (!match) return res.status(404).json({ error: 'Match not found.' });
    const since = Number(raw);
    if (since >= match.seq) return res.json({ balls: [] });
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    res.type('json').write('{"balls":[');
    let first = true;
    try {
      for await (const ball of replay(db, id, since, match.seq)) {
        if (res.destroyed) return;
        if (!res.write((first ? '' : ',') + JSON.stringify(ball))) {
          await once(res, 'drain', { signal: controller.signal });
        }
        first = false;
      }
      res.end(']}');
    } catch (error) {
      if (!res.destroyed) throw error;
    }
  });
  routes.post('/:id/simulate', requireUser, requireAdmin, async (req, res) => {
    const ball = await appendBall(db, String(req.params.id), false);
    if (!ball) return res.status(404).json({ error: 'Match not found.' });
    return res.status(200).json({ ball });
  });
  return routes;
}
