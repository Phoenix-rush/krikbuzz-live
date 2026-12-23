import { expect, it } from 'vitest';
import {
  advance,
  initial,
  type BallEvent,
  type Outcome,
  type ScoreView,
} from '../shared/cricket.js';
import { applyBall } from '../web/useLiveMatch.js';

const fixture = { id: 'demo', oversPerSide: 1 };
const first: ScoreView = { seq: 0, state: initial(), recent: [], lastBallAt: null };
function delivery(view: ScoreView, outcome: Outcome): BallEvent {
  return {
    type: 'ball',
    matchId: fixture.id,
    seq: view.seq + 1,
    createdAt: '2026-12-23T00:00:00.000Z',
    ...advance(view.state, outcome, fixture.oversPerSide).ball,
  };
}
it('replays extras and innings changes with the same state as the server, retaining 24 recent balls', () => {
  let current = first;
  let server = initial();
  const outcomes: Outcome[] = ['1', 'Wd', 'Nb', 'W', '4', '1', '2', '6', '2', 'W', '0', '3'];
  for (let i = 0; i < 120; i++) {
    const outcome = outcomes[i % outcomes.length]!;
    server = advance(server, outcome, 1).state;
    current = applyBall(current, delivery(current, outcome), fixture);
    expect(current.state).toEqual(server);
  }
  expect(current.state.game).toBeGreaterThan(1);
  expect(current.recent.map((b) => b.seq)).toEqual(Array.from({ length: 24 }, (_, i) => 120 - i));
  expect(first.state).toEqual(initial());
});
it('does not apply a duplicate twice or rewind after a stale frame', () => {
  const b = delivery(first, '4');
  const once = applyBall(first, b, fixture);
  expect(applyBall(once, b, fixture)).toBe(once);
  const twice = applyBall(once, delivery(once, 'Wd'), fixture);
  expect(applyBall(twice, b, fixture)).toBe(twice);
});
it('leaves the cursor intact on a gap, wrong match or inconsistent event', () => {
  const b = delivery(first, '6');
  for (const change of [
    { seq: 2 },
    { matchId: 'other' },
    { score: 5 },
    { createdAt: 'bad' },
    { batter: 10 },
  ]) {
    expect(() => applyBall(first, { ...b, ...change }, fixture)).toThrow();
  }
  expect(first.seq).toBe(0);
  expect(applyBall(first, b, fixture).state.score).toBe(6);
});
