import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    fileParallelism: false,
    maxWorkers: 1,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    reporters: ['verbose'],
    env: {
      NODE_ENV: 'test',
      JWT_SECRET: 'test-only-secret-never-use-in-production-123456789',
    },
  },
});
