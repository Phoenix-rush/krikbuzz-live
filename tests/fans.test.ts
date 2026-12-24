import 'dotenv/config';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { Client } from 'pg';
import request from 'supertest';
import { beforeAll, afterAll, afterEach, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createApp } from '../server/app.js';
import { connectDatabase } from '../server/db.js';
import * as deliveries from '../server/deliveries.js';
import { settleOver } from '../server/predictions.js';
import { attachRealtime } from '../server/realtime.js';
import type { BallEvent, Outcome } from '../shared/cricket.js';
import { pointsFor, buckets, type FanFrame } from '../shared/fans.js';

const url = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
if (!url) throw Error('Configure the local PostgreSQL test database');
const schema = 'kb_fans_' + randomBytes(12).toString('hex');
const temp = new Client({ connectionString: url });
const db = connectDatabase(url, schema);
const app = createApp({ db, secret: randomBytes(48).toString('base64url') });
const server = createServer(app);
let stop: () => void;
let origin: string;
const sockets = new Set<WebSocket>();
beforeAll(async () => {
  await temp.connect();
  await temp.query('CREATE SCHEMA "' + schema + '"');
  await temp.query('SET search_path TO "' + schema + '"');
  for (const dir of (await readdir('prisma/migrations', { withFileTypes: true }))
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort())
    await temp.query(await readFile('prisma/migrations/' + dir + '/migration.sql', 'utf8'));
  stop = attachRealtime(server, db);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw Error('Missing test port');
  origin = 'ws://127.0.0.1:' + addr.port;
});
afterEach(() => {
  for (const ws of sockets) ws.terminate();
  sockets.clear();
  vi.restoreAllMocks();
});
afterAll(async () => {
  stop?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await db.$disconnect();
  try {
    await temp.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
  } finally {
    await temp.end();
  }
});

const path = (id: string) => '/api/matches/' + id;
async function match(oversPerSide = 3) {
  const id = randomUUID();
  await db.match.create({ data: { id, home: 'A', away: 'B', venue: 'Park', oversPerSide } });
  return id;
}
async function signup(name = 'Ira') {
  const r = await request(app)
    .post('/api/auth/signup')
    .send({ name, email: randomUUID() + '@example.org', password: randomBytes(12).toString('hex') })
    .expect(201);
  return 'Bearer ' + r.body.token;
}
const predict = (id: string, token: string, over: number, bucket = '0-5', innings = 1) =>
  request(app)
    .post(path(id) + '/predictions')
    .set('Authorization', token)
    .send({ innings, over, bucket });
const chat = (id: string, token: string, text: string) =>
  request(app)
    .post(path(id) + '/chat')
    .set('Authorization', token)
    .send({ text });
const deliver = (id: string, outcome: Outcome) => deliveries.appendBall(db, id, false, outcome);
async function sendBalls(id: string, outcomes: Outcome[]) {
  let last: BallEvent | null = null;
  for (const outcome of outcomes) last = await deliver(id, outcome);
  return last!;
}
function view(id: string, fans = true) {
  const ws = new WebSocket(origin + '/ws?matchId=' + id + '&since=0' + (fans ? '&fans=1' : ''));
  const events: (FanFrame | BallEvent)[] = [];
  const received = new Map<number, number>();
  sockets.add(ws);
  ws.on('message', (raw) => {
    const event = JSON.parse(raw.toString());
    if (event.type === 'ball') received.set(event.seq, Date.now() - Date.parse(event.createdAt));
    events.push(event);
  });
  return { open: once(ws, 'open'), events, received };
}

it('handles each edge of all three scoring buckets', () => {
  for (const n of [0, 5, 6, 10, 11, 26]) {
    expect(buckets.map((b) => pointsFor(b, n))).toEqual(
      n < 6 ? [10, 3, 0] : n < 11 ? [3, 10, 3] : [0, 3, 10],
    );
  }
});
it('enforces auth, request shape, valid targets and match existence', async () => {
  const id = await match(),
    token = await signup();
  for (const route of ['/predictions', '/chat'])
    await request(app)
      .post(path(id) + route)
      .send({})
      .expect(401);
  await request(app)
    .get(path(id) + '/predictions')
    .expect(401);
  await request(app)
    .get(path(id) + '/leaderboard')
    .expect(200, { seq: 0, leaderboard: [] });
  await request(app)
    .get(path(randomUUID()) + '/leaderboard')
    .expect(404);
  await chat(randomUUID(), token, 'hi').expect(404);
  await predict(randomUUID(), token, 1).expect(404);
  await predict(id, token, 1, '5-10').expect(400);
  await predict(id, token, 0).expect(400);
  await predict(id, token, 1, '0-5', 0).expect(400);
  await predict(id, token, 2).expect(409);
  await predict(id, token, 1).set('X-Match-Game', '2').expect(409);
  await request(app)
    .post(path(id) + '/predictions')
    .set('Authorization', token)
    .send({ innings: 1, over: 1, bucket: '0-5', points: 10 })
    .expect(400);
  for (const text of ['   ', 'x'.repeat(281), '\u200B']) await chat(id, token, text).expect(400);
});
it.each(['Wd', 'Nb'] as const)(
  'locks on a starting %s, including when no legal ball exists',
  async (first) => {
    const id = await match(),
      token = await signup();
    await deliver(id, first);
    await predict(id, token, 1).expect(409);
    const a = await Promise.all(buckets.map((bucket) => predict(id, token, 2, bucket)));
    expect(a.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await db.prediction.count({ where: { matchId: id } })).toBe(1);
    await sendBalls(id, ['0', '0', '0', '0', '0', '0']);
    const other = await signup();
    await predict(id, other, 2).expect(201);
    await deliver(id, first);
    await predict(id, await signup(), 2).expect(409);
  },
);
it('includes extras, settles exactly once, ties ranks and keeps picks private', async () => {
  const id = await match();
  const users = await Promise.all(['Aria', 'Bella', 'Cole', 'Dina'].map((n) => signup(n)));
  for (const [i, token] of users.entries()) await predict(id, token, 1, buckets[i % 3]).expect(201);
  const last = await sendBalls(id, ['Wd', 'Nb', '2', '0', '0', '1', '0', '0']);
  expect(last.score).toBe(5);
  await db.$transaction((tx) => settleOver(tx, last));
  const { body } = await request(app)
    .get(path(id) + '/leaderboard')
    .expect(200);
  expect(body.leaderboard.map((u: { points: number; rank: number }) => [u.rank, u.points])).toEqual(
    [
      [1, 10],
      [1, 10],
      [3, 3],
      [4, 0],
    ],
  );
  expect(JSON.stringify(body)).not.toMatch(/email|password|bucket|@example/);
  const mine = await request(app)
    .get(path(id) + '/predictions')
    .set('Authorization', users[0]!)
    .expect(200);
  expect(mine.body.predictions).toEqual([
    { game: 1, innings: 1, over: 1, bucket: '0-5', points: 10, runs: 5, voided: false },
  ]);
});
it('voids unplayed overs, scores a partial chase, and scopes identical picks by game and innings', async () => {
  const id = await match(2),
    token = await signup();
  await predict(id, token, 1).expect(201);
  await sendBalls(id, ['1', '0', '0', '0', '0', '0', '0']);
  await predict(id, token, 1, '0-5', 2).expect(201);
  await sendBalls(id, ['0', '0', '0', '0', '0']);
  await deliver(id, 'Wd');
  await predict(id, token, 2, '11+', 2).expect(201);
  const finish = await deliver(id, 'Wd');
  expect(finish?.phase).toBe('complete');
  await predict(id, token, 1).set('X-Match-Game', '1').expect(409);
  await predict(id, token, 1).set('X-Match-Game', '2').expect(201);
  const mine = await request(app)
    .get(path(id) + '/predictions')
    .set('Authorization', token)
    .expect(200);
  expect(
    mine.body.predictions.map((p: { game: number; points: number | null; voided: boolean }) => [
      p.game,
      p.points,
      p.voided,
    ]),
  ).toEqual([
    [2, null, false],
    [1, null, true],
    [1, 10, false],
    [1, 10, false],
  ]);
});
it('rejects abuse without persisting it, limits simultaneous writes and reopens after ten seconds', async () => {
  const id = await match(),
    token = await signup();
  for (const msg of ['you are an idiot', 'nobody wants you here', 'chutiya', 'f.u.c.k you'])
    await chat(id, token, msg).expect(422);
  expect(await db.chatMessage.count({ where: { matchId: id } })).toBe(0);
  const requests = await Promise.all(
    Array.from({ length: 7 }, (_, i) => chat(id, token, 'Great ball ' + i)),
  );
  expect(requests.filter((r) => r.status === 201)).toHaveLength(5);
  expect(
    requests.filter((r) => r.status === 429 && Number(r.headers['retry-after']) > 0),
  ).toHaveLength(2);
  await chat(await match(), token, 'Wicket').expect(429);
  await chat(id, await signup('Vivek'), 'Nice chase').expect(201);
  await db.chatMessage.updateMany({
    where: { matchId: id },
    data: { createdAt: new Date(Date.now() - 11000) },
  });
  await chat(id, token, '  Good catch!  ').expect(201);
  const { body } = await request(app)
    .get(path(id) + '/chat')
    .expect(200);
  expect(body.messages).toHaveLength(7);
  expect(body.messages.at(-1).text).toBe('Good catch!');
  expect(JSON.stringify(body)).not.toMatch(/email|password|@example|idiot/);
});
it('keeps 50 fan streams ordered under concurrent chat and prediction traffic and preserves ball-only mode', async () => {
  const id = await match(),
    token = await signup(),
    other = await signup('Ria');
  const audience = Array.from({ length: 50 }, () => view(id));
  const raw = view(id, false),
    different = view(await match());
  await Promise.all([...audience, raw, different].map((v) => v.open));
  await predict(id, token, 1, '6-10').expect(201);
  await deliver(id, '1');
  await vi.waitFor(() => expect(audience.every((v) => v.received.has(1))).toBe(true), {
    timeout: 5000,
  });
  await Promise.all([
    chat(id, token, 'Nice drive').expect(201),
    chat(id, other, 'Great cricket').expect(201),
    chat(id, other, 'go die').expect(422),
    predict(id, other, 2).expect(201),
    sendBalls(id, ['Wd', '2', '0', '4', '0', '1']),
  ]);
  await vi.waitFor(() => expect(audience.every((v) => v.events.length === 10)).toBe(true), {
    timeout: 5000,
  });
  const messages = (
    await request(app)
      .get(path(id) + '/chat')
      .expect(200)
  ).body.messages;
  const stats = (
    await request(app)
      .get(path(id) + '/leaderboard')
      .expect(200)
  ).body;
  expect(stats.leaderboard[0].points).toBe(10);
  for (const v of audience) {
    expect(v.events.filter((e) => e.type === 'ball').map((b) => b.seq)).toEqual([
      1, 2, 3, 4, 5, 6, 7,
    ]);
    expect(
      v.events
        .filter((e) => e.type === 'chat')
        .map((c) => c.message)
        .sort((a, b) => a.id - b.id),
    ).toEqual(messages);
    expect(v.events.find((e) => e.type === 'leaderboard')).toEqual({
      type: 'leaderboard',
      matchId: id,
      ...stats,
    });
  }
  const samples = audience.flatMap((v) => [...v.received.values()]);
  expect(samples).toHaveLength(350);
  expect(Math.min(...samples)).toBeGreaterThanOrEqual(-2);
  const max = Math.max(...samples);
  console.info('Mixed load, 50 fans × 7 balls, max local latency (ms)', max);
  expect(max).toBeLessThanOrEqual(1000);
  expect(raw.events.map((e) => e.type)).toEqual(Array(7).fill('ball'));
  expect(different.events).toEqual([]);
});

it('round-trips absolute time in a UTC session even when the database host uses another time zone', async () => {
  const [clock] = await db.$queryRaw<
    Array<{ stamp: Date; ms: bigint }>
  >`SELECT CURRENT_TIMESTAMP AS stamp, (EXTRACT(EPOCH FROM CURRENT_TIMESTAMP)*1000)::bigint AS ms`;
  expect(Math.abs(clock!.stamp.getTime() - Number(clock!.ms))).toBeLessThanOrEqual(1);
});
it('rolls settlement and score back together when an over-ending write fails', async () => {
  const id = await match(),
    token = await signup();
  await predict(id, token, 1).expect(201);
  await sendBalls(id, ['1', '0', '0', '0', '0']);
  await temp.query(
    `ALTER TABLE "Prediction" ADD CONSTRAINT fail_last_pick CHECK ("matchId" <> '${id}' OR "points" IS NULL)`,
  );
  try {
    await expect(deliver(id, '1')).rejects.toThrow();
    expect((await db.match.findUniqueOrThrow({ where: { id } })).seq).toBe(5);
    expect(await db.ball.count({ where: { matchId: id } })).toBe(5);
    expect((await db.prediction.findFirstOrThrow({ where: { matchId: id } })).points).toBeNull();
  } finally {
    await temp.query('ALTER TABLE "Prediction" DROP CONSTRAINT fail_last_pick');
  }
  await deliver(id, '1');
  expect((await db.prediction.findFirstOrThrow({ where: { matchId: id } })).points).toBe(10);
});
