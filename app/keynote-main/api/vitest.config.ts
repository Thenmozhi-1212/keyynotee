import { defineConfig } from 'vitest/config';

// The tests share one real MySQL test database, so test files run one after another.
export default defineConfig({
  test: {
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
