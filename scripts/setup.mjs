import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const password = randomBytes(24).toString('hex');
const config = [
  'POSTGRES_PASSWORD=' + password,
  'DATABASE_URL=postgresql://krikbuzz:' + password + '@127.0.0.1:54329/krikbuzz',
  'JWT_SECRET=' + randomBytes(48).toString('base64url'),
  'PORT=4000',
  '',
].join('\n');
try {
  writeFileSync('.env', config, { flag: 'wx', mode: 0o600 });
  console.log('Local .env created. Keep it private.');
} catch (err) {
  if (err.code !== 'EEXIST') throw err;
  console.log('Existing .env left unchanged.');
}
