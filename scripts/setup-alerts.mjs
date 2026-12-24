// Run in the project root with Node 24. Never print the generated private key.
import { generateVAPIDKeys } from 'web-push';
import { readFileSync, writeFileSync, chmodSync } from 'node:fs';
const path = '.env';
const previous = readFileSync(path, 'utf8');
const present = ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'].filter((k) =>
  new RegExp('^' + k + '[ \\t]*=[ \\t]*[^\\s#]+', 'm').test(previous),
);
if (present.length === 3) console.log('Existing VAPID settings preserved.');
else if (present.length)
  throw Error(
    'Partial VAPID configuration. Preserve the existing key pair and complete the settings privately.',
  );
else {
  const key = generateVAPIDKeys();
  const subject = new URL(process.argv[2] || 'https://16.4.142.9/');
  if (subject.protocol !== 'https:' || subject.username || subject.password)
    throw Error('Provide the public HTTPS origin.');
  const clean = previous.replace(
    /^VAPID_(?:PUBLIC_KEY|PRIVATE_KEY|SUBJECT)[ \t]*=[ \t]*\r?$/gm,
    '',
  );
  writeFileSync(
    path,
    clean.trimEnd() +
      '\nVAPID_SUBJECT=' +
      subject.origin +
      '/\nVAPID_PUBLIC_KEY=' +
      key.publicKey +
      '\nVAPID_PRIVATE_KEY=' +
      key.privateKey +
      '\n',
    { mode: 0o600 },
  );
  if (process.platform !== 'win32') chmodSync(path, 0o600);
  console.log('Created server-side VAPID settings in the ignored .env file.');
}
