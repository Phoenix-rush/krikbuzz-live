// Use in the project root after npm run build, with the ignored server environment.
// Also works as node --input-type=module < scripts/check-studio.mjs from /app.
import 'dotenv/config';
import { pathToFileURL } from 'node:url';
const { initial, advance } = await import(pathToFileURL(process.cwd() + '/dist/shared/cricket.js'));
const here = pathToFileURL(process.cwd() + '/dist/server/');
const { composePlan, lineFor } = await import(new URL('commentary.js', here));
const { answerFrom, describeInnings } = await import(new URL('match-ai.js', here));
if (!process.env.GEMINI_API_KEY?.trim() || process.env.KB_AI === 'local') {
  console.error('Gemini is not enabled. No provider test performed.');
  process.exitCode = 2;
} else {
  let state = initial();
  const balls = [];
  for (const requested of ['4', '1', '0', '6', 'W', '2']) {
    const next = advance(state, requested, 1);
    state = next.state;
    balls.push({
      ...next.ball,
      type: 'ball',
      matchId: 'example',
      seq: balls.length + 1,
      createdAt: new Date().toISOString(),
    });
  }
  const plan = await composePlan();
  const commentary =
    Boolean(plan) && balls.every((b) => lineFor(b, plan).commentarySource === 'gemini');
  const answer = await answerFrom(
    'Who is the top scorer?',
    { id: 'example', home: 'Rockets', away: 'Tides', oversPerSide: 1 },
    { state, seq: 6, recent: [...balls].reverse(), lastBallAt: null },
    balls,
  );
  const recap = await describeInnings(balls, 'Rockets');
  const result = {
    commentary,
    ask: answer.engine === 'gemini' && answer.answer.includes('6 ('),
    recap: recap.engine === 'gemini' && recap.highlights.length === 3,
  };
  console.log(JSON.stringify(result));
  if (!Object.values(result).every(Boolean)) {
    console.error(
      'One or more checks used fallback. Check the provider budget, response schema and connectivity without printing secrets.',
    );
    process.exitCode = 1;
  }
}
