import { readEnv } from '../server/env.js';
import { connectDatabase } from '../server/db.js';

const email = process.argv[2]?.trim().toLowerCase();
if (!email) throw new Error('Usage: npm run admin:promote -- <existing controlled test email>');
const env = readEnv(process.env);
const db = connectDatabase(env.DATABASE_URL);
try {
  const user = await db.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) throw new Error('First create a controlled account on this database.');
  await db.user.update({ where: { id: user.id }, data: { role: 'admin' } });
  console.log('Admin access granted to user ID ' + user.id + '. Refresh the account page.');
} finally {
  await db.$disconnect();
}
