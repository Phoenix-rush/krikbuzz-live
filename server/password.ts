import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

// Versioning the format lets a later login rehash a legacy password.
const version = 'scrypt-v1';
const options = { N: 1 << 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, options, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return [version, salt.toString('base64url'), key.toString('base64url')].join('$');
}

export async function verifyPassword(password: string, encoded?: string) {
  // Spend the same hashing work when an email has no registered account.
  const [format, rawSalt, digest] = encoded?.split('$') ?? [];
  const salt = rawSalt ? Buffer.from(rawSalt, 'base64url') : Buffer.alloc(16);
  const expected = digest ? Buffer.from(digest, 'base64url') : Buffer.alloc(64);
  const actual = await derive(password, salt);
  return (
    format === version && expected.length === actual.length && timingSafeEqual(expected, actual)
  );
}
