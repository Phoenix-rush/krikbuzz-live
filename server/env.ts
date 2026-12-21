import 'dotenv/config';
import { z } from 'zod';

export function readEnv(env: NodeJS.ProcessEnv) {
  const fields = z
    .object({
      DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//),
      JWT_SECRET: z.string().min(43),
      PORT: z.coerce.number().int().min(1).max(65535).default(4000),
      TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    })
    .safeParse(env);
  if (!fields.success) {
    const keys = fields.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new Error('Check .env fields: ' + keys + '. See README for setup.');
  }
  return fields.data;
}
