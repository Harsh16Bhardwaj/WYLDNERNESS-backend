import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

if (process.env.NODE_ENV === 'test' && !process.env.TEST_DATABASE_URL) {
  throw new Error(
    'Set TEST_DATABASE_URL to a separate disposable database before running backend tests.',
  );
}

const connectionString =
  process.env.NODE_ENV === 'test' ? process.env.TEST_DATABASE_URL : process.env.DATABASE_URL;

if (process.env.NODE_ENV === 'test' && connectionString && process.env.DATABASE_URL) {
  const test = new URL(connectionString);
  const normal = new URL(process.env.DATABASE_URL);
  const sameHost =
    test.hostname.replace('-pooler', '') === normal.hostname.replace('-pooler', '');
  if (sameHost && test.pathname === normal.pathname) {
    throw new Error(
      'TEST_DATABASE_URL must use a separate database or Neon branch, not the normal database.',
    );
  }
}

if (!connectionString) {
  throw new Error('DATABASE_URL is required. Configure the private backend environment.');
}

const adapter = new PrismaPg({
  connectionString,
  max: 5,
  connectionTimeoutMillis: 15_000,
});

// One client/pool per server process. Do not create clients in request handlers.
export const prisma = new PrismaClient({
  adapter,
  transactionOptions: { maxWait: 15_000, timeout: 30_000 },
});
