import { it, expect } from 'vitest';
import { initial, advance, rate, overs, draw, nextState, type Outcome } from '../shared/cricket.js';

function play(sequence: Outcome[], limit = 20) {
  return sequence.reduce((s, o) => advance(s, o, limit).state, initial());
}
it('counts extras without consuming legal balls', () => {
  const s = play(['4', '2', '1', '3', '0', 'Wd', '0']);
  expect([s.score, s.extras, overs(s.legalBalls), rate(s.score, s.legalBalls)]).toEqual([
    11,
    1,
    '1.0',
    11,
  ]);
  expect(rate(4, 0)).toBe(0);
  expect(rate(10, 5)).toBe(12);
});
it('keeps the original state immutable and swaps on singles', () => {
  const s = initial();
  const expected = initial();
  const n = advance(s, '1').state;
  expect(s).toEqual(expected);
  expect([n.striker, n.partner]).toEqual([1, 0]);
});
it('swaps twice for a single on the last ball', () => {
  expect(play(['0', '0', '0', '0', '0', '1']).striker).toBe(0);
});
it('puts the new batter at the other end after a sixth-ball wicket', () => {
  const s = play(['0', '0', '0', '0', '0', 'W']);
  expect([s.striker, s.partner, s.wickets]).toEqual([1, 2, 1]);
  expect(advance(s, '0').ball.bowler).toBe(9);
});
it('carries a free hit through a wide and suppresses a bowled wicket', () => {
  const s = play(['Nb', 'Wd', 'W']);
  expect([s.score, s.legalBalls, s.wickets, s.freeHit]).toEqual([2, 1, 0, false]);
  expect(s.batting[0]?.balls).toBe(2);
});
it('finishes at ten wickets and allows the chase to end on a wide', () => {
  const allOut = play(Array<Outcome>(10).fill('W'));
  expect(allOut.phase).toBe('interval');
  expect(allOut.wickets).toBe(10);
  const chase = advance(allOut, 'Wd').state;
  expect([chase.target, chase.score, chase.phase, chase.legalBalls]).toEqual([1, 1, 'complete', 0]);
  expect(advance(chase, '4').state).toMatchObject({ game: 2, innings: 1, score: 4, target: null });
});
it('handles the normal T20 limit and a tied chase', () => {
  const s = play(Array<Outcome>(240).fill('0'));
  expect([s.phase, s.first, s.score, s.legalBalls]).toEqual(['complete', 0, 0, 120]);
});
it('allows the fielding side to defend a total', () => {
  const s = play(['4', '0', '0', '0', '0', '0', '1', '1', '0', '0', '0', '0'], 1);
  expect(s).toMatchObject({ phase: 'complete', target: 5, score: 2 });
});
it('preserves totals over a deterministic multi-game run', () => {
  let seed = 48271;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let s = initial();
  for (let i = 0; i < 5000; i++) {
    const pre = nextState(s);
    const { state, ball } = advance(s, draw(random));
    expect(state.legalBalls).toBe(pre.legalBalls + Number(ball.legal));
    expect(state.score).toBe(state.batting.reduce((a, b) => a + b.runs, 0) + state.extras);
    expect(state.score).toBe(state.bowling.reduce((a, b) => a + b.conceded, 0));
    expect(state.wickets).toBe(state.batting.filter((b) => b.out).length);
    s = state;
  }
  expect(s.game).toBeGreaterThan(1);
});
