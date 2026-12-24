import 'dotenv/config';
// Only server-side prompts assembled from whitelisted categories ever reach this client.
export type Generate = (
  system: string,
  input: object,
  priority?: 'interactive' | 'background',
) => Promise<unknown>;
export function makeGenerator(key: string | undefined, call: typeof fetch = fetch): Generate {
  const times: number[] = [];
  let cooldown = 0,
    active = 0;
  const limit = (value: string | undefined, max: number, normal: number) => {
    const n = Number(value);
    return Number.isInteger(n) && n >= 0 ? Math.min(max, n) : normal;
  };
  const perMinute = limit(process.env.KB_AI_RPM, 30, 4);
  const perDay = limit(process.env.KB_AI_DAILY, 500, 64);
  return async (system, input, priority = 'interactive') => {
    const now = Date.now();
    while (times.length && times[0]! <= now - 86400000) times.shift();
    const recent = times.filter((t) => t > now - 60000).length;
    if (!key || active >= 2 || now < cooldown || recent >= perMinute || times.length >= perDay)
      return null;
    times.push(now);
    active++;
    try {
      const response = await call(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent',
        {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(priority === 'background' ? 9000 : 3200),
          headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: 'user', parts: [{ text: JSON.stringify(input) }] }],
            generationConfig: {
              temperature: priority === 'background' ? 0.55 : 0.1,
              maxOutputTokens: priority === 'background' ? 2800 : 420,
              responseMimeType: 'application/json',
            },
          }),
        },
      );
      if (!response.ok) {
        cooldown = Date.now() + (response.status === 429 ? 120000 : 30000);
        return null;
      }
      const c = (await response.json()).candidates?.[0];
      if (c?.finishReason !== 'STOP') return null;
      const result = c.content.parts
        .filter((p: { thought?: boolean }) => !p.thought)
        .map((p: { text: string }) => p.text)
        .join('');
      return JSON.parse(result);
    } catch {
      cooldown = Date.now() + 20000;
      return null;
    } finally {
      active--;
    }
  };
}
export const generate = makeGenerator(
  process.env.VITEST || process.env.KB_AI === 'local'
    ? undefined
    : process.env.GEMINI_API_KEY?.trim(),
);
