import 'dotenv/config';
import { createModerator } from '../server/moderation.ts';
const key = process.env.GEMINI_API_KEY?.trim();
if (process.env.KB_MODERATION !== 'gemini' || !key) {
  console.error(
    'Live check skipped. Configure KB_MODERATION=gemini and a server-side GEMINI_API_KEY privately.',
  );
  process.exitCode = 2;
} else {
  const result = await createModerator(key)('What a beautiful cover drive!');
  if (result.engine !== 'gemini' || result.block) {
    console.error(
      'Gemini check failed. No successful remote ALLOW. Check free quota, model access and response time.',
    );
    process.exitCode = 1;
  } else console.log('Gemini returned ALLOW for synthetic cricket text.');
}
