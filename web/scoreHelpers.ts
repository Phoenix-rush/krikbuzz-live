import type { BallEvent, Outcome, State } from '../shared/cricket.js';

export type DeliveryKind = 'four' | 'six' | 'wicket' | 'noball' | 'wide' | 'dot' | 'run';
export type AnimatedOutcome = '4' | '6' | 'W' | 'Nb' | 'Wd';

export const TEAM_META = {
  home: { label: 'Home', accent: '#5144cd', surface: '#eeedff' },
  away: { label: 'Away', accent: '#b54426', surface: '#ffebe3' },
} as const;

export function classifyOutcome(outcome: Outcome): DeliveryKind {
  switch (outcome) {
    case '4':
      return 'four';
    case '6':
      return 'six';
    case 'W':
      return 'wicket';
    case 'Nb':
      return 'noball';
    case 'Wd':
      return 'wide';
    case '0':
      return 'dot';
    default:
      return 'run';
  }
}

export function deliveryHeadline(outcome: Outcome): string {
  switch (outcome) {
    case '4':
      return 'FOUR!';
    case '6':
      return 'SIX!';
    case 'W':
      return 'WICKET!';
    case 'Nb':
      return 'NO BALL';
    case 'Wd':
      return 'WIDE';
    case '0':
      return 'DOT BALL';
    case '1':
      return '1 RUN';
    default:
      return outcome + ' RUNS';
  }
}

export function formatDeliveryNumber(ball: Pick<BallEvent, 'over' | 'ballInOver'>): string {
  return `${ball.over - 1}.${ball.ballInOver}`;
}

export function formatOverRuns(runs: number): string {
  return `${runs} ${runs === 1 ? 'run' : 'runs'} this over`;
}

export function formatBallsRemaining(remaining: number): string {
  if (remaining <= 0) return 'Over complete';
  return `${remaining} ${remaining === 1 ? 'ball' : 'balls'} remaining`;
}

export function deliveryAriaLabel(ball: BallEvent): string {
  const detail = ball.wicket
    ? 'wicket'
    : ball.outcome === 'Nb'
      ? 'no-ball, 1 extra'
      : ball.outcome === 'Wd'
        ? 'wide, 1 extra'
        : ball.runs === 1
          ? '1 run'
          : ball.runs + ' runs';
  return 'Delivery ' + ball.seq + ', ' + detail;
}

export function getAnimatedOutcome(
  previousSeq: number | null,
  nextSeq: number,
  latest?: BallEvent,
): AnimatedOutcome | null {
  if (previousSeq === null || nextSeq <= previousSeq || !latest || latest.seq !== nextSeq) {
    return null;
  }
  if (
    latest.outcome === '4' ||
    latest.outcome === '6' ||
    latest.outcome === 'W' ||
    latest.outcome === 'Nb' ||
    latest.outcome === 'Wd'
  ) {
    return latest.outcome;
  }
  return null;
}

export interface OverSummary {
  overNumber: number;
  legalSlots: Array<BallEvent | null>;
  extras: BallEvent[];
  overRuns: number;
  legalCount: number;
}

export function buildCurrentOver(recent: BallEvent[], state: State): OverSummary {
  const last = recent[0];
  if (!last) {
    return {
      overNumber: 1,
      legalSlots: Array.from({ length: 6 }, () => null),
      extras: [],
      overRuns: 0,
      legalCount: 0,
    };
  }
  const overBalls = recent
    .filter((b) => b.game === state.game && b.innings === state.innings && b.over === last.over)
    .reverse();

  const legalBalls = overBalls.filter((b) => b.legal).slice(0, 6);
  const extras = overBalls.filter((b) => !b.legal);
  const legalSlots: Array<BallEvent | null> = Array.from(
    { length: 6 },
    (_, index) => legalBalls[index] ?? null,
  );
  const overRuns = overBalls.reduce((total, b) => total + b.runs, 0);

  return {
    overNumber: last.over,
    legalSlots,
    extras,
    overRuns,
    legalCount: legalBalls.length,
  };
}

export function splitRecentDeliveries(recent: BallEvent[], visibleCount = 5) {
  return {
    primary: recent.slice(0, visibleCount),
    overflow: recent.slice(visibleCount),
  };
}

export type SquadPlayerStatus = 'striker' | 'non-striker' | 'out' | 'yet-to-bat' | 'bowling';

export function getPlayerStatus(
  state: State | null,
  viewedSide: 'home' | 'away',
  playerIndex: number,
): { status: SquadPlayerStatus | null; statText: string | null } {
  if (!state) return { status: null, statText: null };

  const battingSide: 'home' | 'away' = state.innings === 1 ? 'home' : 'away';
  if (viewedSide === battingSide) {
    const line = state.batting[playerIndex];
    if (!line) return { status: null, statText: null };
    if (state.phase === 'playing' && playerIndex === state.striker) {
      return { status: 'striker', statText: `${line.runs} (${line.balls})` };
    }
    if (state.phase === 'playing' && playerIndex === state.partner) {
      return { status: 'non-striker', statText: `${line.runs} (${line.balls})` };
    }
    if (line.out) {
      return { status: 'out', statText: `${line.runs} (${line.balls})` };
    }
    if (line.balls > 0 || line.runs > 0) {
      return { status: 'non-striker', statText: `${line.runs} (${line.balls})` };
    }
    return { status: 'yet-to-bat', statText: null };
  }

  const line = state.bowling[playerIndex];
  const activeBowler = 10 - (Math.floor(state.legalBalls / 6) % 5);
  if (!line) return { status: null, statText: null };
  if (state.phase === 'playing' && playerIndex === activeBowler) {
    return { status: 'bowling', statText: `${line.wickets}/${line.conceded}` };
  }
  if (line.bowled > 0 || line.conceded > 0) {
    return { status: null, statText: `${line.wickets}/${line.conceded}` };
  }
  return { status: null, statText: null };
}
