import type { BallEvent, Outcome } from '../shared/cricket.js';
import { names, shortLine } from '../shared/studio.js';
import type { Database } from './db.js';
import { generate, type Generate } from './gemini.js';

// Gemini composes a reusable language plan. An entry is a sequence of grammar
// choices, never free text. Only a delivery supplies names and numbers.
const clauses: Record<Outcome, string[]> = {
  '0': ['BAT cannot score', 'BOWL keeps BAT quiet', 'A dot for BOWL', 'No run for BAT'],
  '1': ['BAT takes a single', 'One run for BAT', 'BAT adds one', 'A single off BOWL'],
  '2': ['BAT collects a pair', 'Two runs for BAT', 'BAT adds two', 'Two off BOWL'],
  '3': ['BAT picks up three', 'Three runs for BAT', 'BAT adds three', 'Three off BOWL'],
  '4': ['BAT hits a four', 'Four runs for BAT', 'BAT finds the boundary', 'Four off BOWL'],
  '6': ['BAT clears the rope', 'Six runs for BAT', 'A maximum for BAT', 'Six off BOWL'],
  W: [
    'BOWL bowls BAT',
    'Bowled! BOWL removes BAT',
    'BAT is bowled by BOWL',
    'Wicket! BOWL bowls BAT',
  ],
  Wd: [
    'Wide from BOWL',
    'BOWL sends down a wide',
    'One extra from a wide',
    'Wide! The over continues',
  ],
  Nb: [
    'No-ball from BOWL',
    'BOWL delivers a no-ball',
    'One extra from a no-ball',
    'No-ball! One extra',
  ],
};
const endings = ['Score', 'That makes it', 'The total is', 'Now'];
const outcomes = Object.keys(clauses) as Outcome[];
type Plan = Record<Outcome, string[]>;
let current: Plan | undefined;
// Exact grammar rejects extra claims, unknown numbers, markup and changing the outcome.
export function validatePlan(raw: unknown): Plan | null {
  if (!raw || typeof raw !== 'object') return null;
  if (Array.isArray(raw) || Object.keys(raw).length !== outcomes.length) return null;
  const clean = {} as Plan;
  for (const k of outcomes) {
    const options = (raw as Record<string, unknown>)[k];
    if (!Array.isArray(options) || options.length < 2 || options.length > 6) return null;
    const codes: string[] = [];
    for (const item of options) {
      if (typeof item !== 'string') return null;
      let code = item;
      if (!/^[0-3][0-3]$/.test(code)) {
        const pair = item.split('|').map((s) => s.trim());
        if (pair.length !== 2) return null;
        const i = clauses[k].indexOf(pair[0]!),
          j = endings.indexOf(pair[1]!);
        if (i < 0 || j < 0) return null;
        code = String(i) + String(j);
      }
      if (codes.includes(code)) return null;
      codes.push(code);
    }
    clean[k] = codes;
  }
  return clean;
}
export function lineFor(b: BallEvent, plan = current) {
  const seq = b.seq;
  const set = plan?.[b.outcome];
  const choice = set?.[(seq + b.batter * 3 + b.over) % set.length];
  const i = choice ? Number(choice[0]) : (seq + b.batter) % 4;
  const j = choice ? Number(choice[1]) : (seq + b.bowler) % 4;
  const { bat, bowl } = names(b);
  const opening = clauses[b.outcome][i]!.replaceAll('BAT', bat).replaceAll('BOWL', bowl);
  const score = b.score + '/' + b.wickets;
  const extra = b.phase === 'playing' && b.freeHitNext ? ' Free hit next.' : '';
  return {
    commentary: opening + '. ' + endings[j] + ' ' + score + '.' + extra,
    commentarySource: choice ? ('gemini' as const) : ('local' as const),
  };
}
export function withLine(b: BallEvent): BallEvent {
  if (b.commentary) return b;
  return { ...b, commentary: shortLine(b), commentarySource: 'local' };
}
export async function composePlan(run: Generate = generate) {
  return validatePlan(
    await run(
      'Write a reusable cricket commentary sheet using ONLY the supplied grammar. For EACH of the nine exact keys in clauses, compose 3 different natural lines. Each line must be an original pairing of a verbatim opening from that outcome and a verbatim ending. Separate the two with |. Keep the literal tokens BAT and BOWL exactly as provided. Example for key 4 is "BAT finds the boundary|That makes it". Do not add scores, punctuation or further claims. Vary the opening and cadence. Return one flat JSON object mapping all nine keys to arrays of these paired strings.',
      { clauses, endings },
      'background',
    ),
  );
}
export async function refreshLanguage(db: Database, run: Generate = generate) {
  const id = 'commentary-v1';
  const saved = await db.matchLanguage.findUnique({ where: { id } });
  if (saved) {
    const valid = validatePlan(saved.payload);
    if (valid) {
      current = valid;
      if (Date.now() - saved.updatedAt.getTime() < 12 * 3600000) return true;
    }
  }
  const plan = await composePlan(run);
  if (!plan) return Boolean(current);
  await db.matchLanguage.upsert({
    where: { id },
    create: { id, payload: plan },
    update: { payload: plan, updatedAt: new Date() },
  });
  current = plan;
  return true;
}
