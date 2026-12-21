import assert from 'node:assert/strict';
const origin = process.argv[2] || 'http://127.0.0.1:4000';
async function get(path) {
  const r = await fetch(new URL(path, origin), { signal: AbortSignal.timeout(10000) });
  assert.equal(r.status, 200, path + ' returned ' + r.status);
  return r;
}
const home = await (await get('/')).text();
assert.match(home, /id="root"/);
assert.deepEqual(await (await get('/api/health')).json(), { status: 'ok' });
assert.deepEqual(await (await get('/api/ready')).json(), { status: 'ok' });
const { matches } = await (await get('/api/matches')).json();
assert.ok(matches.some((match) => match.id === 'demo'));
const response = await fetch(new URL('/api/matches/demo/simulate', origin), {
  method: 'POST',
  signal: AbortSignal.timeout(10000),
});
assert.equal(response.status, 401);
console.log('Web shell, health, readiness, demo and unauthenticated simulator guard passed.');
