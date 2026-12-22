import { describe, it, expect } from 'vitest';
import { advance, initial, type BallEvent, type Outcome } from '../shared/cricket.js';
import {
  buildCurrentOver,
  classifyOutcome,
  deliveryHeadline,
  formatBallsRemaining,
  formatDeliveryNumber,
  formatOverRuns,
  getAnimatedOutcome,
  getPlayerStatus,
  splitRecentDeliveries,
} from '../web/scoreHelpers.js';

function playSequence(outcomes: Outcome[], limit = 20) {
  let state = initial();
  const events: BallEvent[] = [];
  for (let i = 0; i < outcomes.length; i++) {
    const { state: next, ball } = advance(state, outcomes[i]!, limit);
    events.unshift({
      type: 'ball',
      matchId: 'demo',
      seq: i + 1,
      createdAt: new Date(1700000000000 + i * 2000).toISOString(),
      ...ball,
    });
    state = next;
  }
  return { state, recent: events };
}

describe('frontend scoreboard view helpers', () => {
  it('fills legal slots, keeps extras separate, and totals runs in the current over', () => {
    const { state, recent } = playSequence(['4', 'Wd', '1', 'Nb', '6']);
    const summary = buildCurrentOver(recent, state);

    expect(summary.overNumber).toBe(1);
    expect(summary.legalCount).toBe(3);
    expect(summary.legalSlots.slice(0, 3).map((b) => b?.outcome)).toEqual(['4', '1', '6']);
    expect(summary.legalSlots.slice(3)).toEqual([null, null, null]);
    expect(summary.extras.map((b) => b.outcome)).toEqual(['Wd', 'Nb']);
    expect(summary.overRuns).toBe(13);
  });

  it('transitions cleanly into the next over after six legal deliveries', () => {
    const { state, recent } = playSequence(['0', '1', '0', '0', '4', '0', '2']);
    const summary = buildCurrentOver(recent, state);

    expect(summary.overNumber).toBe(2);
    expect(summary.legalCount).toBe(1);
    expect(summary.legalSlots[0]?.outcome).toBe('2');
    expect(summary.legalSlots.slice(1)).toEqual([null, null, null, null, null]);
    expect(summary.overRuns).toBe(2);
  });

  it('triggers animations only for genuinely new special deliveries, never on initial load', () => {
    const { recent } = playSequence(['4']);
    const fourBall = recent[0]!;

    expect(getAnimatedOutcome(null, 1, fourBall)).toBeNull();
    expect(getAnimatedOutcome(1, 1, fourBall)).toBeNull();
    expect(getAnimatedOutcome(2, 1, fourBall)).toBeNull();
    expect(getAnimatedOutcome(0, 1, fourBall)).toBe('4');

    for (const outcome of ['4', '6', 'W', 'Nb', 'Wd'] as const) {
      const { recent: next } = playSequence([outcome]);
      expect(getAnimatedOutcome(0, 1, next[0])).toBe(outcome);
    }

    const { recent: dot } = playSequence(['0']);
    expect(getAnimatedOutcome(0, 1, dot[0])).toBeNull();
  });

  it('splits recent deliveries into five primary rows and expandable older rows', () => {
    const { recent } = playSequence(['0', '1', '2', '4', '6', 'W', '1', '4']);
    const { primary, overflow } = splitRecentDeliveries(recent, 5);

    expect(primary.map((b) => b.seq)).toEqual([8, 7, 6, 5, 4]);
    expect(overflow.map((b) => b.seq)).toEqual([3, 2, 1]);
  });

  it('maps striker, non-striker, dismissed, and active bowler status from match state', () => {
    const { state } = playSequence(['4', 'W', '1']);
    // Batter 0 scored 4 and remained non-striker after batter 2 took a single? Let's verify:
    // Ball 1: batter 0 scores 4 (striker=0, partner=1)
    // Ball 2: batter 0 is bowled W (out=true, next striker=2, partner=1)
    // Ball 3: batter 2 scores 1 (striker=1, partner=2)
    expect(getPlayerStatus(state, 'home', 1)).toEqual({ status: 'striker', statText: '0 (0)' });
    expect(getPlayerStatus(state, 'home', 2)).toEqual({ status: 'non-striker', statText: '1 (1)' });
    expect(getPlayerStatus(state, 'home', 0)).toEqual({ status: 'out', statText: '4 (2)' });
    expect(getPlayerStatus(state, 'home', 3)).toEqual({ status: 'yet-to-bat', statText: null });
    expect(getPlayerStatus(state, 'away', 10)).toEqual({ status: 'bowling', statText: '1/5' });
  });

  it('classifies outcomes and headlines consistently', () => {
    expect(classifyOutcome('4')).toBe('four');
    expect(classifyOutcome('6')).toBe('six');
    expect(classifyOutcome('W')).toBe('wicket');
    expect(classifyOutcome('Nb')).toBe('noball');
    expect(classifyOutcome('Wd')).toBe('wide');
    expect(deliveryHeadline('6')).toBe('SIX!');
    expect(deliveryHeadline('Nb')).toBe('NO BALL');
  });

  it('formats conventional cricket delivery notation across overs and illegal deliveries', () => {
    // First delivery of match = 0.1
    const first = playSequence(['1']);
    expect(formatDeliveryNumber(first.recent[0]!)).toBe('0.1');
    expect(first.recent[0]!.overs).toBe('0.1');

    // Sixth legal delivery = 0.6 while cumulative scoreboard overs = 1.0
    const sixLegal = playSequence(['0', '1', '0', '2', '1', '0']);
    expect(formatDeliveryNumber(sixLegal.recent[0]!)).toBe('0.6');
    expect(sixLegal.recent[0]!.overs).toBe('1.0');

    // First delivery of second over = 1.1
    const secondOverFirst = playSequence(['0', '1', '0', '2', '1', '0', '4']);
    expect(formatDeliveryNumber(secondOverFirst.recent[0]!)).toBe('1.1');
    expect(secondOverFirst.recent[0]!.overs).toBe('1.1');

    // Second delivery of twelfth over = 11.2 (67 legal balls = 11 overs + 1 ball, then 68th = 11.2)
    const twelfthOverSecond = playSequence(Array<Outcome>(68).fill('0'));
    expect(formatDeliveryNumber(twelfthOverSecond.recent[0]!)).toBe('11.2');
    expect(twelfthOverSecond.recent[0]!.overs).toBe('11.2');
    expect(buildCurrentOver(twelfthOverSecond.recent, twelfthOverSecond.state).overNumber).toBe(12);

    // Wide and no-ball stay in the current ball slot without advancing legal delivery count
    const openingWide = playSequence(['Wd', 'Nb', '4']);
    const [legalFour, noBall, wide] = openingWide.recent;
    expect(formatDeliveryNumber(wide!)).toBe('0.1');
    expect(wide!.legal).toBe(false);
    expect(wide!.legalBalls).toBe(0);
    expect(formatDeliveryNumber(noBall!)).toBe('0.1');
    expect(noBall!.legal).toBe(false);
    expect(noBall!.legalBalls).toBe(0);
    expect(formatDeliveryNumber(legalFour!)).toBe('0.1');
    expect(legalFour!.legal).toBe(true);
    expect(legalFour!.legalBalls).toBe(1);

    // Wide right after over 1 ends belongs to over 2 (1.1) with cumulative overs still 1.0
    const overTwoWide = playSequence(['0', '0', '0', '0', '0', '0', 'Wd', '1']);
    expect(formatDeliveryNumber(overTwoWide.recent[1]!)).toBe('1.1');
    expect(overTwoWide.recent[1]!.overs).toBe('1.0');
    expect(formatDeliveryNumber(overTwoWide.recent[0]!)).toBe('1.1');
    expect(overTwoWide.recent[0]!.overs).toBe('1.1');
  });

  it('pluralizes over run totals and remaining balls accurately', () => {
    expect(formatOverRuns(0)).toBe('0 runs this over');
    expect(formatOverRuns(1)).toBe('1 run this over');
    expect(formatOverRuns(2)).toBe('2 runs this over');
    expect(formatBallsRemaining(1)).toBe('1 ball remaining');
    expect(formatBallsRemaining(2)).toBe('2 balls remaining');
    expect(formatBallsRemaining(6)).toBe('6 balls remaining');
    expect(formatBallsRemaining(0)).toBe('Over complete');
  });
});
