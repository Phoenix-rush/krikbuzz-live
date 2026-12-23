// Only run against an instance you own or have permission to test.
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';

const origin = new URL(process.argv[2] || 'http://127.0.0.1:4000');
const count = Number(process.argv[3] || 20);
assert(['http:', 'https:'].includes(origin.protocol) && !origin.username && !origin.password);
assert(Number.isInteger(count) && count >= 5 && count <= 120, 'Choose 5–120 deliveries');
const fans = 50;
const endpoint = '/api/matches/demo/';
async function get(path) {
  const res = await fetch(new URL(path, origin), {
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(res.status, 200, path);
  return res.json();
}
async function calibrate() {
  // The DB timestamp is sampled between request send and response receipt.
  // Intersect offset intervals, allow 1 ms of truncation in either direction.
  let low = -Infinity,
    high = Infinity;
  for (let i = 0; i < 5; i++) {
    const sent = Date.now();
    const { epochMs } = await get('/api/clock');
    const received = Date.now();
    assert(Number.isSafeInteger(epochMs));
    low = Math.max(low, epochMs - received - 1);
    high = Math.min(high, epochMs - sent + 1);
  }
  assert(low <= high, 'Clock changed during calibration');
  return { low, high };
}
const active = new Set();
let failure;
function openFan(since) {
  const url = new URL('/ws?matchId=demo&since=' + since, origin);
  url.protocol = origin.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(url, { handshakeTimeout: 10000, perMessageDeflate: false });
  const fan = { ws, cursor: since, records: new Map(), opened: false };
  active.add(fan);
  ws.on('open', () => {
    fan.opened = true;
  });
  ws.on('message', (raw, binary) => {
    const received = Date.now();
    try {
      assert(!binary, 'Expected a text frame');
      const event = JSON.parse(raw.toString());
      assert.equal(event.type, 'ball');
      assert.equal(event.matchId, 'demo');
      assert.equal(event.seq, fan.cursor + 1, 'Duplicate, gap or out-of-order frame');
      assert(Number.isFinite(Date.parse(event.createdAt)));
      fan.records.set(event.seq, { event, received });
      fan.cursor = event.seq;
    } catch (error) {
      failure ??= error;
    }
  });
  ws.on('error', (e) => {
    if (active.has(fan)) failure ??= e;
  });
  ws.on('close', (code) => {
    if (active.has(fan)) failure ??= Error('Unexpected socket close ' + code);
  });
  return fan;
}
function drop(fan) {
  active.delete(fan);
  fan.ws.terminate();
}
async function until(condition, label, timeout = 12500) {
  const end = Date.now() + timeout;
  while (!condition()) {
    if (failure) throw failure;
    assert(Date.now() < end, 'Timeout waiting for ' + label);
    await sleep(15);
  }
  if (failure) throw failure;
}

try {
  const before = await calibrate();
  const initial = (await get(endpoint + 'score')).seq;
  const clients = Array.from({ length: fans }, () => openFan(initial));
  const probe = openFan(initial);
  await until(() => [...active].every((f) => f.opened), 'all connections');
  const start = (await get(endpoint + 'score')).seq;
  const end = start + count;
  console.log(
    'Connected',
    fans,
    'viewers plus one independent reconnect probe. Starting after',
    start,
  );
  await until(() => probe.cursor > start, 'first live ball');
  const leftAt = probe.cursor;
  drop(probe);
  await until(() => clients[0].cursor >= leftAt + 3, 'three missed balls', 16000);
  const resumeHead = (await get(endpoint + 'score')).seq;
  assert(resumeHead >= leftAt + 3);
  const rejoined = openFan(leftAt);
  const target = Math.max(end, resumeHead + 1);
  await until(
    () => clients.every((c) => c.cursor >= end) && rejoined.cursor >= target,
    'complete live and replay sequences',
    count * 3200 + 12000,
  );

  const { balls } = await get(endpoint + 'balls?since=' + start);
  const after = await calibrate();
  const low = Math.max(before.low, after.low),
    high = Math.min(before.high, after.high);
  assert(low <= high, 'Clock drift detected. Rerun on stable hosts.');
  assert(balls.length >= target - start);
  const timings = [];
  const perBall = [];
  for (let seq = start + 1; seq <= target; seq++) {
    const expected = balls[seq - start - 1];
    assert.equal(expected.seq, seq);
    const check = seq <= leftAt ? probe : rejoined;
    assert.deepEqual(check.records.get(seq)?.event, expected, 'Reconnect mismatch at ' + seq);
    if (seq > end) continue;
    const values = clients.map((c) => {
      const record = c.records.get(seq);
      assert.deepEqual(record?.event, expected, 'REST/WS mismatch at ' + seq);
      return record.received - Date.parse(expected.createdAt) + (low + high) / 2;
    });
    timings.push(...values);
    perBall.push({ seq, maxMs: Math.max(...values) });
  }
  if (failure) throw failure;
  timings.sort((a, b) => a - b);
  const pct = (p) => timings[Math.ceil(timings.length * p) - 1];
  const margin = (high - low) / 2;
  const worst = pct(1) + margin;
  const report = {
    origin: origin.origin,
    clients: fans,
    balls: count,
    observations: timings.length,
    first: start + 1,
    last: end,
    missedOnPurpose: resumeHead - leftAt,
    replayedThrough: resumeHead,
    resumedLiveThrough: target,
    gaps: 0,
    duplicates: 0,
    outOfOrder: 0,
    restMismatches: 0,
    latencyMs: {
      p50: pct(0.5),
      p95: pct(0.95),
      p99: pct(0.99),
      max: pct(1),
      clockUncertainty: margin,
      conservativeMax: worst,
    },
    worstBall: perBall.sort((a, b) => b.maxMs - a.maxMs)[0].seq,
  };
  console.log(JSON.stringify(report, null, 2));
  assert(timings[0] + margin >= 0, 'Check DB/client clock drift');
  assert(worst <= 1000, 'Worst case including clock uncertainty exceeds 1 second');
  console.log('PASS — every measured delivery reached all 50 clients within the limit.');
} finally {
  for (const fan of active) drop(fan);
}
