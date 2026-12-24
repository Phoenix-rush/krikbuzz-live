import { afterEach, expect, it, vi } from 'vitest';
import { makeGenerator } from '../server/gemini.js';

const minute = 60_000;
const day = 1440 * minute;

function setup(daily = 64, rpm = 4) {
  vi.stubEnv('KB_AI_DAILY', String(daily));
  vi.stubEnv('KB_AI_RPM', String(rpm));
  let time = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => time);
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"index":0}' }] } }],
    }),
  );
  const run = makeGenerator('test-only', fetcher);
  return {
    run,
    fetcher,
    tick: (ms: number) => {
      time += ms;
    },
  };
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('keeps Q&A available after 63 automatic innings and spreads recap work through a day', async () => {
  const { run, tick, fetcher } = setup();
  expect(await run('language', {}, 'background')).not.toBeNull();
  let recaps = 0;
  for (let i = 1; i <= 342; i++) {
    tick(252_000);
    if (await run('summary', {}, 'recap')) recaps++;
    if (i === 63) expect(await run('ask', {})).toEqual({ index: 0 });
  }
  expect(recaps).toBeGreaterThanOrEqual(24);
  expect(recaps).toBeLessThanOrEqual(28);
  expect(fetcher).toHaveBeenCalledTimes(recaps + 2);
  expect(await run('ask', {})).toEqual({ index: 0 });
});

it('keeps both kinds of automatic work available during a Q&A burst', async () => {
  const { run, tick } = setup();
  for (let i = 0; i < 32; i++) {
    expect(await run('ask', {})).not.toBeNull();
    tick(minute);
  }
  expect(await run('ask', {})).toBeNull();
  expect(await run('language', {}, 'background')).not.toBeNull();
  expect(await run('summary', {}, 'recap')).not.toBeNull();
  expect(await run('another summary', {}, 'recap')).toBeNull();
});

it('observes one shared per-minute ceiling across all uses', async () => {
  const { run, tick, fetcher } = setup(64, 2);
  await run('language', {}, 'background');
  await run('summary', {}, 'recap');
  expect(await run('ask', {})).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(2);
  tick(minute);
  expect(await run('ask', {})).toEqual({ index: 0 });
});

it('recovers capacity exactly at the rolling 24 hour boundary', async () => {
  const { run, tick, fetcher } = setup(4);
  await run('ask', {});
  await run('ask', {});
  await run('language', {}, 'background');
  await run('summary', {}, 'recap');
  expect(fetcher).toHaveBeenCalledTimes(4);
  tick(day - 1);
  for (const lane of ['interactive', 'recap', 'background'] as const)
    expect(await run('check', {}, lane)).toBeNull();
  tick(1);
  for (const lane of ['interactive', 'recap', 'background'] as const)
    expect(await run('check', {}, lane)).toEqual({ index: 0 });
});

it('honours disabled and minimal limits without sending extra model calls', async () => {
  for (const [daily, rpm] of [
    [0, 4],
    [64, 0],
    [1, 4],
  ] as const) {
    const { run, fetcher } = setup(daily, rpm);
    await run('language', {}, 'background');
    await run('summary', {}, 'recap');
    await run('ask', {});
    await run('ask again', {});
    expect(fetcher).toHaveBeenCalledTimes(daily === 1 ? 1 : 0);
    vi.restoreAllMocks();
  }
});
