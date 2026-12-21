import 'dotenv/config';
import { randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { Client } from 'pg';
import { SignJWT } from 'jose';
import request from 'supertest';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { createApp } from '../server/app.js';
import { connectDatabase } from '../server/db.js';
import { verifyPassword } from '../server/password.js';
import { readEnv } from '../server/env.js';

// Each test run owns one temporary schema. Leave public tables completely alone.
const url = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
if (!url) throw new Error('Set TEST_DATABASE_URL or run npm run local first.');
const schema = 'kb_test_' + randomBytes(12).toString('hex');
const temp = new Client({ connectionString: url });
const secret = randomBytes(48).toString('base64url');
const db = connectDatabase(url, schema);
const app = createApp({ db, secret });
const agent = request(app);
const password = randomBytes(12).toString('hex');
function registration() {
  return { email: randomUUID() + '@example.org', password, name: 'Test Fan' };
}
const signup = (data: unknown) => agent.post('/api/auth/signup').send(data as object);
const login = (email: string, pw: string) =>
  agent.post('/api/auth/login').send({ email, password: pw });
const simulate = (token: string) =>
  agent.post('/api/matches/demo/simulate').auth(token, { type: 'bearer' });

beforeAll(async () => {
  await temp.connect();
  await temp.query('CREATE SCHEMA "' + schema + '"');
  await temp.query('SET search_path TO "' + schema + '"');
  const folder = 'prisma/migrations';
  for (const migration of (await readdir(folder, { withFileTypes: true }))
    .filter((dir) => dir.isDirectory())
    .map((dir) => dir.name)
    .sort()) {
    await temp.query(await readFile(folder + '/' + migration + '/migration.sql', 'utf8'));
  }
});
afterAll(async () => {
  await db.$disconnect();
  try {
    await temp.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
  } finally {
    await temp.end();
  }
});

it('returns the exact public liveness response and a DB readiness response', async () => {
  await agent.get('/api/health').expect(200, { status: 'ok' });
  await agent.get('/api/ready').expect(200, { status: 'ok' });
});
it('serves demo without a login', async () => {
  const { body } = await agent.get('/api/matches').expect(200);
  expect(body.matches).toContainEqual(expect.objectContaining({ id: 'demo', oversPerSide: 20 }));
});
it('normalizes email, persists a hash and returns only safe user fields', async () => {
  const data = registration();
  const { body } = await signup({ ...data, email: '  ' + data.email.toUpperCase() + '  ' }).expect(
    201,
  );
  expect(body).toEqual({
    token: expect.any(String),
    user: { id: expect.any(String), role: 'fan', email: data.email, name: data.name },
  });
  const row = await db.user.findUniqueOrThrow({ where: { email: data.email } });
  expect(row.passwordHash).not.toContain(password);
  expect(await verifyPassword(password, row.passwordHash)).toBe(true);
  const signedIn = await login(data.email.toUpperCase(), password).expect(200);
  expect(signedIn.body).toEqual({ token: expect.any(String), user: body.user });
  await agent
    .get('/api/auth/me')
    .auth(signedIn.body.token, { type: 'bearer' })
    .expect(200, { user: body.user });
});
it('returns one conflict for two concurrent requests for the same normalized email', async () => {
  const data = registration();
  const responses = await Promise.all([
    signup(data),
    signup({ ...data, email: data.email.toUpperCase() }),
  ]);
  expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
  expect(await db.user.count({ where: { email: data.email } })).toBe(1);
});
it('rejects role injection and invalid input', async () => {
  const data = registration();
  for (const override of [
    { role: 'admin' },
    { name: '   ' },
    { email: 'bad' },
    { password: 'short' },
    { name: 'a'.repeat(51) },
  ]) {
    await signup({ ...data, ...override }).expect(400);
  }
  expect(await db.user.count({ where: { email: data.email } })).toBe(0);
});
it('does not leak whether an email exists on failed login', async () => {
  const data = registration();
  await signup(data).expect(201);
  const wrong = await login(data.email, 'wrong-password').expect(401);
  const missing = await login(registration().email, password).expect(401);
  expect(wrong.body).toEqual(missing.body);
});
it('rejects missing or invalid bearer tokens', async () => {
  await agent.post('/api/matches/demo/simulate').expect(401);
  await simulate('bogus').expect(401);
  await agent.get('/api/auth/me').expect(401);
});
it('rejects a genuinely signed but expired token and a wrong audience', async () => {
  const { body } = await signup(registration()).expect(201);
  for (const [aud, expiry] of [
    ['krikbuzz-fan-api', '-5m'],
    ['other', '5m'],
  ] as const) {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('krikbuzz-live')
      .setAudience(aud)
      .setSubject(body.user.id)
      .setIssuedAt()
      .setExpirationTime(expiry)
      .sign(new TextEncoder().encode(secret));
    await simulate(token).expect(401);
  }
});
it('checks the current database role even for an already issued token', async () => {
  const { body } = await signup(registration()).expect(201);
  const overview = () => agent.get('/api/admin/overview').auth(body.token, { type: 'bearer' });
  const where = { id: body.user.id };
  await overview().expect(403);
  await simulate(body.token).expect(403);
  await db.user.update({ where, data: { role: 'admin' } });
  const admin = await overview().expect(200);
  expect(admin.body.matches).toBe(1);
  await simulate(body.token).expect(501); // Replace with delivery assertions on Day 2.
  await db.user.update({ where, data: { role: 'fan' } });
  await overview().expect(403);
  await db.user.delete({ where });
  await overview().expect(401);
});
it('limits repeated sign-in requests', async () => {
  const limited = request(createApp({ db, secret, authLimit: 2 }));
  for (const code of [400, 400, 429]) await limited.post('/api/auth/login').send({}).expect(code);
});
it('rejects malformed and oversized JSON with JSON responses', async () => {
  await agent
    .post('/api/auth/login')
    .type('json')
    .send('{')
    .expect('Content-Type', /json/)
    .expect(400);
  await signup({ name: 'x'.repeat(17000) }).expect(413);
});
it('returns JSON for unknown API routes', async () => {
  await agent.get('/api/missing').expect('Content-Type', /json/).expect(404);
});
it('refuses an empty signing key', () => {
  expect(() => readEnv({ DATABASE_URL: url, JWT_SECRET: '' })).toThrow(/JWT_SECRET/);
});
