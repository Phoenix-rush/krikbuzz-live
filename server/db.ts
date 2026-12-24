import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client.js';

export function connectDatabase(connectionString: string, schema = 'public') {
  const adapter = new PrismaPg(
    { connectionString, options: '-c timezone=UTC', max: 8, connectionTimeoutMillis: 5_000 },
    { schema },
  );
  return new PrismaClient({ adapter });
}
export type Database = ReturnType<typeof connectDatabase>;
