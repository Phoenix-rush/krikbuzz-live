import { aiRoutes } from './match-ai.js';
import { wicketRoutes } from './wickets.js';
import { fanRoutes } from './fan-routes.js';
import { matchRoutes } from './match-routes.js';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { resolve } from 'node:path';
import type { Database } from './db.js';
import { createAuth } from './auth.js';

interface Options {
  db: Database;
  secret: string;
  proxyHops?: number;
  authLimit?: number;
}
export function createApp({ db, secret, proxyHops = 0, authLimit = 60 }: Options) {
  const app = express();
  app.disable('x-powered-by');
  if (proxyHops > 0) app.set('trust proxy', proxyHops);
  app.use(helmet({ contentSecurityPolicy: { directives: { 'upgrade-insecure-requests': null } } }));
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '16kb' }));
  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  app.get('/api/ready', async (_req, res) => {
    try {
      await db.$queryRaw`SELECT 1`;
      return res.json({ status: 'ok' });
    } catch {
      return res.status(503).json({ error: 'Database unavailable.' });
    }
  });
  // Same clock as Ball.createdAt. Used by the end-to-end latency check.
  app.get('/api/clock', async (_req, res) => {
    const [sample] = await db.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS "now"`;
    if (!sample) return res.sendStatus(503);
    return res.json({ epochMs: sample.now.getTime() });
  });
  const auth = createAuth(db, secret);
  app.use(
    ['/api/auth/signup', '/api/auth/login'],
    rateLimit({
      windowMs: 60_000,
      limit: authLimit,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      message: { error: 'Too many sign-in attempts. Try again in a minute.' },
    }),
  );
  app.use('/api/auth', auth.router);
  app.get('/api/matches', async (_req, res) => {
    const matches = await db.match.findMany({
      orderBy: { createdAt: 'asc' },
      select: { id: true, home: true, away: true, venue: true, oversPerSide: true },
    });
    return res.json({ matches });
  });
  app.get('/api/admin/overview', auth.requireUser, auth.requireAdmin, async (_req, res) => {
    const [users, matches] = await Promise.all([db.user.count(), db.match.count()]);
    res.json({ users, matches });
  });

  app.use('/api/matches', aiRoutes(db));
  app.use('/api/matches', wicketRoutes(db, auth.requireUser));
  app.use('/api/matches', fanRoutes(db, auth.requireUser));
  app.use('/api/matches', matchRoutes(db, auth.requireUser, auth.requireAdmin));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown API route.' }));
  app.use(express.static(resolve('dist/web'), { index: 'index.html' }));
  const onError: ErrorRequestHandler = (err, _req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.type === 'entity.parse.failed')
      return res.status(400).json({ error: 'Malformed JSON.' });
    if (err.type === 'entity.too.large')
      return res.status(413).json({ error: 'Request too large.' });
    if (err.status === 415) return res.status(415).json({ error: 'Unsupported body encoding.' });
    console.error('Request failed', err.name, err.code ?? '');
    res.status(500).json({ error: 'Request failed. Please try again.' });
  };
  app.use(onError);
  return app;
}
