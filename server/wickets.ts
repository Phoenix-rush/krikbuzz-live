import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { sendNotification } from 'web-push';
import type { Database } from './db.js';
import type { BallEvent } from '../shared/cricket.js';
import { names } from '../shared/studio.js';

export function pushConfig() {
  const publicKey = process.env.VAPID_PUBLIC_KEY,
    privateKey = process.env.VAPID_PRIVATE_KEY,
    subject = process.env.VAPID_SUBJECT;
  if (!publicKey || !privateKey || !subject || !/^https:\/\/|^mailto:/.test(subject))
    return undefined;
  return { publicKey, privateKey, subject };
}
export function allowedEndpoint(value: string) {
  try {
    const u = new URL(value);
    if (
      u.protocol !== 'https:' ||
      u.port ||
      u.username ||
      u.password ||
      u.hash ||
      u.pathname.length < 8 ||
      u.href !== value
    )
      return false;
    return (
      [
        'fcm.googleapis.com',
        'updates.push.services.mozilla.com',
        'web.push.apple.com',
        'push.apple.com',
      ].includes(u.hostname) ||
      /^[a-z0-9.-]+\.notify\.windows\.com$/.test(u.hostname) ||
      /^[a-z0-9.-]+\.push\.apple\.com$/.test(u.hostname)
    );
  } catch {
    return false;
  }
}
const endpoint = z.string().max(1700).refine(allowedEndpoint);
const subscription = z
  .object({
    endpoint,
    keys: z
      .object({
        p256dh: z.string().regex(/^[\w-]{87}$/),
        auth: z.string().regex(/^[\w-]{22}$/),
      })
      .strict(),
  })
  .strict();
export function wicketRoutes(db: Database, auth: RequestHandler) {
  const router = Router();
  router.get('/:id/alerts', async (req, res) => {
    if (!(await db.match.findUnique({ where: { id: req.params.id }, select: { id: true } })))
      return res.status(404).json({ error: 'Match not found.' });
    return res.json({ publicKey: pushConfig()?.publicKey ?? null });
  });
  router.post('/:id/alerts', auth, async (req, res) => {
    const value = subscription.safeParse(req.body);
    if (!value.success) return res.status(400).json({ error: 'Invalid browser subscription.' });
    if (!pushConfig())
      return res.status(503).json({ error: 'Web Push is not configured on this host.' });
    const matchId = String(req.params.id),
      userId = res.locals.user.id as string;
    const data = { matchId, userId, endpoint: value.data.endpoint, ...value.data.keys };
    if (!(await db.match.findUnique({ where: { id: matchId }, select: { id: true } })))
      return res.status(404).json({ error: 'Match not found.' });
    const current = await db.wicketSubscription.findUnique({ where: { endpoint: data.endpoint } });
    if (current && current.userId !== userId)
      return res
        .status(409)
        .json({ error: 'Reset alerts in your browser settings before changing accounts.' });
    if (!current && (await db.wicketSubscription.count({ where: { userId } })) >= 6)
      return res.status(429).json({ error: 'Too many devices. Disable alerts on another device.' });
    // An endpoint cannot be reassigned to a different user by an update.
    if (current)
      await db.wicketSubscription.updateMany({ where: { id: current.id, userId }, data });
    else
      try {
        await db.wicketSubscription.create({ data });
      } catch (e) {
        if ((e as { code?: string }).code !== 'P2002') throw e;
        return res.status(409).json({ error: 'Subscription already registered.' });
      }
    return res.status(201).json({ enabled: true });
  });
  router.delete('/:id/alerts', auth, async (req, res) => {
    const value = z.object({ endpoint }).strict().safeParse(req.body);
    if (!value.success) return res.status(400).json({ error: 'Invalid endpoint.' });
    await db.wicketSubscription.deleteMany({
      where: {
        matchId: String(req.params.id),
        userId: res.locals.user.id,
        endpoint: value.data.endpoint,
      },
    });
    return res.json({ enabled: false });
  });
  return router;
}
export async function sendWicket(
  db: Database,
  b: BallEvent,
  send: typeof sendNotification = sendNotification,
  config = pushConfig(),
) {
  if (!config || !b.wicket) return;
  const payload = JSON.stringify({
    title: 'Wicket! ' + names(b).bat + ' is out',
    body: names(b).bowl + ' strikes · ' + b.score + '/' + b.wickets,
    tag: 'kb-' + b.matchId + '-' + b.seq,
  });
  let cursor: string | undefined;
  do {
    const page = await db.wicketSubscription.findMany({
      where: { matchId: b.matchId, ...(cursor ? { id: { gt: cursor } } : {}) },
      orderBy: { id: 'asc' },
      take: 12,
    });
    await Promise.allSettled(
      page.map(async (record) => {
        if (!allowedEndpoint(record.endpoint)) return;
        try {
          await send(
            { endpoint: record.endpoint, keys: { p256dh: record.p256dh, auth: record.auth } },
            payload,
            { TTL: 45, urgency: 'high', timeout: 4500, vapidDetails: config },
          );
        } catch (e) {
          const status = (e as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410)
            await db.wicketSubscription.deleteMany({ where: { id: record.id, auth: record.auth } });
        }
      }),
    );
    cursor = page.length === 12 ? page.at(-1)?.id : undefined;
  } while (cursor);
}
