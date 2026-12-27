import { describe, expect, it } from 'vitest';
import { createCompanion } from '../../src/build';
import { assertNoUnspentAt33, measureBuilds, savePart } from './balance-core';

describe('DES-78 companion build measurement', () => {
  it('fails clearly if a level-33 companion has unspent points', () => {
    const c = createCompanion('unspent-id', 'barbarian', 33);
    c.statPoints = 1;
    expect(() => assertNoUnspentAt33(c)).toThrow(/unspent-id.*barbarian/);
  });

  it('matches pure-class (70.0% ± 2.2) at L12 and 3+ class (1.3% ± 0.7) at L21 over 4000 companions', () => {
    const res = measureBuilds(4000);
    savePart('builds', res);

    expect(res.pureAt12Pct, `pure12=${res.pureAt12Pct}`).toBeGreaterThanOrEqual(70.0 - 2.2);
    expect(res.pureAt12Pct, `pure12=${res.pureAt12Pct}`).toBeLessThanOrEqual(70.0 + 2.2);
    expect(res.threePlusAt21Pct, `three21=${res.threePlusAt21Pct}`).toBeGreaterThanOrEqual(1.3 - 0.7);
    expect(res.threePlusAt21Pct, `three21=${res.threePlusAt21Pct}`).toBeLessThanOrEqual(1.3 + 0.7);
  }, 120_000);
});
