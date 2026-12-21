import { Router, type RequestHandler } from 'express';
import { SignJWT, jwtVerify } from 'jose';
import { z } from 'zod';
import { Prisma } from './generated/client.js';
import type { Database } from './db.js';
import { hashPassword, verifyPassword } from './password.js';
import type { PublicUser } from '../shared/contracts.js';

const credentials = z.strictObject({
  email: z.string().trim().max(254).toLowerCase().pipe(z.email()),
  password: z.string().min(8).max(128),
});
const registration = credentials.extend({
  name: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u),
});
const publicFields = { id: true, name: true, email: true, role: true } as const;
const issuer = 'krikbuzz-live';
const audience = 'krikbuzz-fan-api';

export function createAuth(db: Database, secret: string) {
  const signingKey = new TextEncoder().encode(secret);
  async function session(user: PublicUser) {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject(user.id)
      .setIssuedAt()
      .setExpirationTime('2h')
      .sign(signingKey);
    return { token, user };
  }
  const router = Router();
  router.post('/signup', async (req, res) => {
    const result = registration.safeParse(req.body);
    if (!result.success)
      return res
        .status(400)
        .json({
          error:
            'Enter a name, a valid email and an 8–128 character password. Use only those three fields.',
        });
    const { email, name, password } = result.data;
    const passwordHash = await hashPassword(password);
    try {
      // The unique constraint arbitrates simultaneous signup requests.
      const user = await db.user.create({
        data: { email, name, passwordHash, role: 'fan' },
        select: publicFields,
      });
      return res.status(201).json(await session(user));
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return res.status(409).json({ error: 'Email already registered. Sign in instead.' });
      }
      throw error;
    }
  });
  router.post('/login', async (req, res) => {
    const result = credentials.safeParse(req.body);
    if (!result.success) return res.status(400).json({ error: 'Enter your email and password.' });
    const { email, password } = result.data;
    const row = await db.user.findUnique({
      where: { email },
      select: { ...publicFields, passwordHash: true },
    });
    const valid = await verifyPassword(password, row?.passwordHash);
    if (!row || !valid) return res.status(401).json({ error: 'Email or password is incorrect.' });
    const { passwordHash, ...user } = row;
    return res.json(await session(user));
  });

  const requireUser: RequestHandler = async (req, res, next) => {
    const unauthorized = () =>
      res.status(401).set('WWW-Authenticate', 'Bearer').json({ error: 'Sign in to continue.' });
    const token = /^Bearer ([^\s]+)$/i.exec(req.get('authorization') ?? '')?.[1];
    if (!token) return unauthorized();
    let id: string;
    try {
      const { payload } = await jwtVerify(token, signingKey, {
        issuer,
        audience,
        algorithms: ['HS256'],
        requiredClaims: ['sub', 'iat', 'exp'],
      });
      id = z.uuid().parse(payload.sub);
    } catch {
      return unauthorized();
    }
    // Re-read the role on every protected action. A demotion takes effect immediately.
    const user = await db.user.findUnique({ where: { id }, select: publicFields });
    if (!user) return unauthorized();
    res.locals.user = user;
    next();
  };
  const requireAdmin: RequestHandler = (_req, res, next) => {
    if (res.locals.user?.role !== 'admin')
      return res.status(403).json({ error: 'Admin access required.' });
    next();
  };
  router.get('/me', requireUser, (_req, res) => res.json({ user: res.locals.user }));
  return { router, requireUser, requireAdmin };
}
