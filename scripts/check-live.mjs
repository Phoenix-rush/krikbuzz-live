import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
const origin = process.argv[2] || 'http://127.0.0.1:4000';
async function get(path) {
  const response = await fetch(new URL('/api/matches/demo/' + path, origin), {
    signal: AbortSignal.timeout(6000),
  });
  assert.equal(response.status, 200);
  return response.json();
}
const before = await get('score');
assert.ok(Number.isSafeInteger(before.seq) && before.seq >= 0);
const deadline = Date.now() + 9000;
let after = before;
while (Date.now() < deadline && after.seq < before.seq + 3) {
  await wait(250);
  after = await get('score');
}
assert.ok(after.seq >= before.seq + 3, 'Expected three new deliveries in nine seconds');
const { balls } = await get('balls?since=' + before.seq);
assert.ok(balls.length >= 3);
let previous = before.seq;
for (const b of balls) {
  assert.equal(b.type, 'ball');
  assert.equal(b.seq, ++previous);
  assert.equal(b.matchId, 'demo');
  assert.equal(b.overs, Math.floor(b.legalBalls / 6) + '.' + (b.legalBalls % 6));
}
const atSnapshot = balls.find((b) => b.seq === after.seq);
assert.equal(atSnapshot?.score, after.state.score);
assert.equal(atSnapshot?.wickets, after.state.wickets);
const gaps = balls.slice(1).map((b, i) => Date.parse(b.createdAt) - Date.parse(balls[i].createdAt));
assert.ok(
  gaps.every((ms) => ms <= 3000 && ms >= 0),
  'Delivery gap outside 0–3000 ms',
);
console.log('Live simulator and REST replay passed.', { from: before.seq, to: previous, gaps });
