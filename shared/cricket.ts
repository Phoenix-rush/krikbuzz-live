export type Outcome = '0' | '1' | '2' | '3' | '4' | '6' | 'W' | 'Wd' | 'Nb';

export function initial(game = 1, innings = 1, first: number | null = null) {
  return {
    game,
    innings,
    first,
    target: first === null ? null : first + 1,
    score: 0,
    wickets: 0,
    legalBalls: 0,
    extras: 0,
    freeHit: false,
    striker: 0,
    partner: 1,
    next: 2,
    batting: Array.from({ length: 11 }, () => ({ runs: 0, balls: 0, out: false })),
    bowling: Array.from({ length: 11 }, () => ({ conceded: 0, bowled: 0, wickets: 0 })),
    phase: 'playing' as 'playing' | 'interval' | 'complete',
  };
}

export type State = ReturnType<typeof initial>;
export const overs = (n: number) => Math.floor(n / 6) + '.' + (n % 6);
export const rate = (runs: number, balls: number) =>
  balls ? Number(((runs * 6) / balls).toFixed(2)) : 0;

export function draw(random = Math.random): Outcome {
  const x = random();
  return x < 0.285
    ? '0'
    : x < 0.61
      ? '1'
      : x < 0.73
        ? '2'
        : x < 0.74
          ? '3'
          : x < 0.87
            ? '4'
            : x < 0.93
              ? '6'
              : x < 0.965
                ? 'W'
                : x < 0.99
                  ? 'Wd'
                  : 'Nb';
}

export function nextState(old: State) {
  if (old.phase === 'complete') return initial(old.game + 1);
  if (old.phase === 'interval') return initial(old.game, 2, old.score);
  return old;
}

// One delivery per call. A state snapshot is kept at the last scored ball.
export function advance(old: State, requested: Outcome, limit = 20) {
  if (!Number.isInteger(limit) || limit < 1) throw new Error('Invalid overs limit');
  const before = nextState(old);
  const s = {
    ...before,
    batting: before.batting.map((p) => ({ ...p })),
    bowling: before.bowling.map((p) => ({ ...p })),
  };
  const over = Math.floor(s.legalBalls / 6) + 1;
  const ballInOver = (s.legalBalls % 6) + 1;
  const batter = s.striker;
  const nonStriker = s.partner;
  const bowler = 10 - ((over - 1) % 5);
  const bat = s.batting[batter];
  const bowl = s.bowling[bowler];
  if (!bat || !bowl || bat.out) throw new Error('Invalid player state');
  // All generated wickets are bowled. A free hit cannot be bowled.
  const outcome = s.freeHit && requested === 'W' ? '0' : requested;
  const legal = outcome !== 'Wd' && outcome !== 'Nb';
  const wicket = outcome === 'W';
  const batRuns = legal && !wicket ? Number(outcome) : 0;
  const extras = legal ? 0 : 1;
  const runs = batRuns + extras;
  s.score += runs;
  s.extras += extras;
  bat.runs += batRuns;
  bowl.conceded += runs;
  if (outcome !== 'Wd') bat.balls++;
  if (outcome === 'Nb') s.freeHit = true;
  if (legal) {
    s.freeHit = false;
    s.legalBalls++;
    bowl.bowled++;
    if (wicket) {
      bat.out = true;
      bowl.wickets++;
      s.wickets++;
      if (s.wickets < 10) s.striker = s.next++;
    } else if (batRuns % 2) {
      [s.striker, s.partner] = [s.partner, s.striker];
    }
  }
  const overEnded = legal && s.legalBalls % 6 === 0;
  const chased = s.target !== null && s.score >= s.target;
  if (chased || s.wickets === 10 || s.legalBalls === limit * 6) {
    s.phase = s.innings === 1 ? 'interval' : 'complete';
  } else if (overEnded) {
    [s.striker, s.partner] = [s.partner, s.striker];
  }
  const ball = {
    game: s.game,
    innings: s.innings,
    over,
    ballInOver,
    batter,
    nonStriker,
    bowler,
    outcome,
    runs,
    batRuns,
    extras,
    wicket,
    legal,
    overEnded,
    freeHit: before.freeHit,
    freeHitNext: s.freeHit,
    score: s.score,
    wickets: s.wickets,
    legalBalls: s.legalBalls,
    overs: overs(s.legalBalls),
    runRate: rate(s.score, s.legalBalls),
    phase: s.phase,
    target: s.target,
  };
  return { state: s, ball };
}
export type BallEvent = ReturnType<typeof advance>['ball'] & {
  type: 'ball';
  commentary?: string;
  commentarySource?: 'gemini' | 'local';
  matchId: string;
  seq: number;
  createdAt: string;
};

export type ScoreView = {
  seq: number;
  state: State;
  recent: BallEvent[];
  lastBallAt: string | null;
};
