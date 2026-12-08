import { beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { resetDatabase } from './helpers/database.js';

if (
  !process.env.TEST_DATABASE_URL ||
  !new URL(process.env.TEST_DATABASE_URL).pathname.startsWith('/wylderness_test_')
) {
  throw new Error('Run npm test to provision a disposable regression database.');
}

beforeAll(resetDatabase);
afterAll(() => prisma.$disconnect());
