import { shortLine } from '../shared/studio.js';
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
import { notifyCommitted } from '../server/committed.js';
import { attachRealtime } from '../server/realtime.js';
import { initial, advance, type BallEvent } from '../shared/cricket.js';

const url = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
if (!url) throw Error('Configure the local PostgreSQL test database');
const schema = 'kb_ws_' + randomBytes(12).toString('hex');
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
async function match() {
  const id = randomUUID();
  await db.match.create({ data: { id, home: 'A', away: 'B', venue: 'Oval', oversPerSide: 1 } });
  return id;
}
function connect(id: string, since = 0) {
  const ws = new WebSocket(origin + '/ws?matchId=' + id + '&since=' + since);
  const balls: BallEvent[] = [];
  sockets.add(ws);
  ws.on('message', (raw) => balls.push(JSON.parse(raw.toString())));
  return { ws, balls, open: once(ws, 'open'), closed: once(ws, 'close') };
}
const waitFor = (balls: BallEvent[], length: number) =>
  vi.waitFor(() => expect(balls).toHaveLength(length), { timeout: 5000, interval: 20 });
it('delivers only the requested match, with the identical REST payload', async () => {
  const a = await match(),
    b = await match();
  const first = connect(a),
    second = connect(b);
  await Promise.all([first.open, second.open]);
  const ballA = await deliveries.appendBall(db, a, false, '4');
  const ballB = await deliveries.appendBall(db, b, false, 'W');
  await Promise.all([waitFor(first.balls, 1), waitFor(second.balls, 1)]);
  expect(first.balls).toEqual([ballA]);
  expect(second.balls).toEqual([ballB]);
  const { body } = await request(app)
    .get('/api/matches/' + a + '/balls?since=0')
    .expect(200);
  expect(first.balls).toEqual(body.balls);
});
it('holds a concurrent commit behind an unfinished replay and ignores duplicate notifications', async () => {
  const id = await match();
  for (const n of ['1', 'Wd', '2'] as const) await deliveries.appendBall(db, id, false, n);
  const original = deliveries.replay;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const hook = vi.spyOn(deliveries, 'replay').mockImplementationOnce(async function* (...args) {
    for await (const event of original(...args)) {
      yield event;
      if (event.seq === 2) await gate;
    }
  });
  const peer = connect(id, 1);
  try {
    await peer.open;
    await waitFor(peer.balls, 1);
    expect(hook).toHaveBeenCalled();
    const live = await deliveries.appendBall(db, id, false, '6');
    notifyCommitted(db, live!);
    expect(peer.balls.map((b) => b.seq)).toEqual([2]);
  } finally {
    release();
  }
  await waitFor(peer.balls, 3);
  expect(peer.balls.map((b) => b.seq)).toEqual([2, 3, 4]);
});
it('replays more than one 500-row page through repeated innings and game changes', async () => {
  const id = await match();
  let state = initial();
  const rows = Array.from({ length: 512 }, (_, i) => {
    const seq = i + 1;
    const step = advance(state, '1', 1);
    state = step.state;
    const { game, innings, over } = step.ball;
    const createdAt = new Date();
    return {
      seq,
      matchId: id,
      game,
      innings,
      over,
      createdAt,
      payload: { type: 'ball', matchId: id, seq, ...step.ball, createdAt: createdAt.toISOString() },
    };
  });
  await db.ball.createMany({ data: rows });
  await db.match.update({ where: { id }, data: { score: state, seq: rows.length } });
  const peer = connect(id, 3);
  await peer.open;
  await waitFor(peer.balls, 509);
  const final = await deliveries.appendBall(db, id, false, 'Wd');
  await waitFor(peer.balls, 510);
  // Compare every original field and the exact display-only fields for old records.
  const expected = rows.slice(3).map(({ payload }) => ({
    ...payload,
    commentary: shortLine({ ...payload, type: 'ball' }),
    commentarySource: 'local',
  }));
  expect(peer.balls).toEqual([...expected, final]);
  const firstOld = await db.ball.findFirstOrThrow({ where: { matchId: id, seq: 4 } });
  expect(firstOld.payload).toEqual(rows[3]!.payload);
});
it('recovers an event committed through a separate database client without a local notification', async () => {
  const id = await match();
  const peer = connect(id);
  await peer.open;
  await deliveries.appendBall(db, id, false, '0');
  await waitFor(peer.balls, 1);
  const other = connectDatabase(url!, schema);
  try {
    const ball = await deliveries.appendBall(other, id, false, 'Nb');
    await waitFor(peer.balls, 2);
    expect(peer.balls[1]).toEqual(ball);
  } finally {
    await other.$disconnect();
  }
});
it('forwards successful admin simulations and no unauthorized writes', async () => {
  const id = await match();
  const peer = connect(id);
  await peer.open;
  const { body } = await request(app)
    .post('/api/auth/signup')
    .send({
      email: randomUUID() + '@example.org',
      password: randomBytes(12).toString('hex'),
      name: 'Fan',
    })
    .expect(201);
  const post = () =>
    request(app)
      .post('/api/matches/' + id + '/simulate')
      .auth(body.token, { type: 'bearer' });
  await post().expect(403);
  await db.user.update({ where: { id: body.user.id }, data: { role: 'admin' } });
  const { body: result } = await post().expect(200);
  await waitFor(peer.balls, 1);
  expect(peer.balls).toEqual([result.ball]);
  expect(result.ball.seq).toBe(1);
});
it('rejects missing, duplicate, negative, fractional and unsafe cursors or identifiers', async () => {
  for (const path of [
    '/wrong',
    '/ws?since=1',
    '/ws?matchId=demo&matchId=other',
    ...['', '-1', '1.5', '2&since=3', '9007199254740992'].map((s) => '/ws?matchId=demo&since=' + s),
  ]) {
    const socket = new WebSocket(origin + path);
    sockets.add(socket);
    const [error] = await once(socket, 'error');
    expect(error.message).toContain('400');
  }
});
it('closes unknown matches, future cursors and attempted client writes', async () => {
  const id = await match();
  const unknown = connect('absent'),
    future = connect(id, 50),
    writer = connect(id);
  await Promise.all([unknown.open, future.open, writer.open]);
  writer.ws.send('{"type":"ball","seq":1}');
  for (const peer of [unknown, future, writer]) {
    expect((await peer.closed)[0]).toBe(1008);
    expect(peer.balls).toHaveLength(0);
  }
});
it('reconnects from the last applied cursor after replacing the hub', async () => {
  const id = await match();
  const first = connect(id);
  await first.open;
  await deliveries.appendBall(db, id, false, '1');
  await waitFor(first.balls, 1);
  stop();
  await first.closed;
  await deliveries.appendBall(db, id, false, '2');
  stop = attachRealtime(server, db);
  const next = connect(id, first.balls[0]!.seq);
  await next.open;
  await waitFor(next.balls, 1);
  await deliveries.appendBall(db, id, false, '3');
  await waitFor(next.balls, 2);
  expect(next.balls.map((b) => b.seq)).toEqual([2, 3]);
});
