import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    passWithNoTests: true,
    // the ledger is sqlite on disk and waits for each write to reach it, which
    // can take seconds on a busy machine
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
