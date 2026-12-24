// From the repo root. Checks only two local processes, without posting chat.
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
const get = async (port, p) => {
  const r = await fetch('http://127.0.0.1:' + port + p, { signal: AbortSignal.timeout(5000) });
  assert.equal(r.status, 200);
  return r.json();
};
const base = await get(4001, '/api/ready');
const { seq } = await get(4000, '/api/matches/demo/score');
const clients = [];
function stream(port) {
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws?matchId=demo&since=' + seq);
  clients.push(ws);
  return new Promise((resolve, reject) => {
    const frames = [];
    ws.on('error', reject).on('close', () => reject(Error('Hub closed early')));
    ws.on('message', (raw) => {
      try {
        const e = JSON.parse(raw.toString());
        assert.equal(e.type, 'ball');
        assert.equal(e.seq, seq + frames.length + 1);
        assert.ok(e.commentary);
        frames.push(e);
        if (frames.length === 4) resolve(frames.slice());
      } catch (err) {
        reject(err);
      }
    });
  });
}
let timer;
try {
  const [a, b] = await Promise.race([
    Promise.all([stream(4000), stream(4001)]),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('Pair timed out')), 18000);
    }),
  ]);
  assert.deepEqual(a, b);
  await new Promise((r) => setTimeout(r, 350));
  const final = await get(4001, '/api/ready');
  const count = final.received - base.received;
  assert.ok(count >= 3, 'No evidence of Redis fan-out');
  console.log(
    JSON.stringify({
      hubs: 2,
      balls: a.length,
      first: a[0].seq,
      last: a.at(-1).seq,
      relayed: count,
      identical: true,
    }),
  );
} finally {
  clearTimeout(timer);
  for (const client of clients) client.terminate();
}
