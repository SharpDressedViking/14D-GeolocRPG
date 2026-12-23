import { describe, expect, it } from 'vitest';
import { measurePace, savePart } from './balance-core';

describe('DES-64 XP pace measurement', () => {
  it('stays within 2% of 5.9, 21.1 and 776', () => {
    const res = measurePace(20000);
    savePart('pace', res);

    expect(Math.abs(res.level1 - 5.9) / 5.9, `L1=${res.level1}`).toBeLessThanOrEqual(0.02);
    expect(Math.abs(res.level9 - 21.1) / 21.1, `L9=${res.level9}`).toBeLessThanOrEqual(0.02);
    expect(Math.abs(res.total - 776) / 776, `total=${res.total}`).toBeLessThanOrEqual(0.02);
  }, 120_000);
});
