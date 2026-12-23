import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    env: {
      TZ: 'Europe/Rome',
    },
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/rules/**/*.test.ts', 'tests/services/**/*.test.ts'],
  },
});
