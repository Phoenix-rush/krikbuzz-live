import type { BallEvent } from './cricket.js';
import { squads } from './squads.js';
export type Engine = 'gemini' | 'local';
export type Recap = {
  game: number;
  innings: number;
  seq: number;
  title: string;
  highlights: string[];
  engine: Engine;
};
export type Answer = {
  answer: string;
  seq: number;
  game: number;
  innings: number;
  engine: Engine;
  supported: boolean;
  topic: string;
};
export function names(b: BallEvent) {
  return {
    bat: squads[b.innings === 1 ? 'home' : 'away'][b.batter]?.[0] ?? 'The batter',
    bowl: squads[b.innings === 1 ? 'away' : 'home'][b.bowler]?.[0] ?? 'The bowler',
  };
}
export function label(b: BallEvent) {
  return b.over - 1 + '.' + b.ballInOver;
}
export function shortLine(b: BallEvent) {
  const { bat, bowl } = names(b);
  const result = {
    W: 'bowled',
    Wd: 'wide',
    Nb: 'no-ball',
    '0': 'dot ball',
    '1': 'one run',
    '2': 'two runs',
    '3': 'three runs',
    '4': 'four',
    '6': 'six',
  }[b.outcome];
  return bowl + ' to ' + bat + ', ' + result + '. ' + b.score + '/' + b.wickets + '.';
}
