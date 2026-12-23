import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    env: {
      TZ: 'Europe/Rome',
    },
    fileParallelism: false,
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/simulation/**/*.test.ts'],
  },
});
