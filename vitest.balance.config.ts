import { defineConfig } from 'vitest/config';
import { BaseSequencer, type TestSpecification } from 'vitest/node';

const ORDER = ['difficulty.test.ts', 'pace.test.ts', 'builds.test.ts', 'report.test.ts'];

class BalanceSequencer extends BaseSequencer {
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const rank = (f: TestSpecification) => {
      const idx = ORDER.findIndex((name) => f.moduleId.replace(/\\/g, '/').endsWith(`/${name}`));
      return idx === -1 ? ORDER.length : idx;
    };
    return [...files].sort((a, b) => rank(a) - rank(b) || a.moduleId.localeCompare(b.moduleId));
  }
}

export default defineConfig({
  test: {
    environment: 'node',
    env: {
      TZ: 'Europe/Rome',
    },
    fileParallelism: false,
    sequence: {
      sequencer: BalanceSequencer,
    },
    globalSetup: ['./tests/simulation/clear-parts.ts'],
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/simulation/**/*.test.ts'],
  },
});
