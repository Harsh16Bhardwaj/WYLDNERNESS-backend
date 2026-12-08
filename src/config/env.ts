import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ quiet: true });

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  JWT_SECRET: z
    .string()
    .min(32, 'Use a random secret of at least 32 characters')
    .refine(
      (value) => !value.startsWith('replace-with-'),
      'Generate your own random JWT secret',
    ),
  DATA_DIR: z.string().min(1).default('data/runtime'),
  DATABASE_URL: z.string().min(1, 'Configure the Neon database connection'),
  DEMO_TRACKING: z.enum(['true', 'false']).optional(),
  RESET_HMAC_SECRET: z
    .string()
    .min(32)
    .refine((value) => !value.startsWith('replace-'), 'Generate your own recovery HMAC secret')
    .optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(465),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  EMAIL_FROM: z.string().optional(),
  FRONTEND_ORIGIN: z.url().refine((value) => {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && value === url.origin;
  }, 'Use an exact HTTP(S) origin without a path or trailing slash'),
});

const result = schema.safeParse({
  ...process.env,
  FRONTEND_ORIGIN:
    process.env.FRONTEND_ORIGIN ??
    (process.env.NODE_ENV === 'production' ? undefined : 'http://localhost:5173'),
});

if (!result.success) {
  const fields = result.error.issues.map(
    (issue) => `${issue.path.join('.')}: ${issue.message}`,
  );
  throw new Error(`Invalid server configuration: ${fields.join('; ')}`);
}

export const env = result.data;
