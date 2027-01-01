import { describe, expect, it } from 'vitest';
import { startBattle } from '../../src/combat';
import { cost } from '../../src/data/economy';
import { BASE_REST_KIND, REST_PROFILES } from '../../src/data/places';
import { HEX } from '../../src/data/talents';
import { newGame } from '../../src/state';
import {
  COMPANION_MATRIX_LEVELS,
  computeCoinShare,
  computeMidRestRatio,
  DIFFICULTY_LEVELS,
  measureDifficulty,
  REV8_COIN_SHARE,
  REV8_MATRIX_ROW_AVG,
  REV8_TUTORIAL_ZONES,
  REV8_TWO_COMP_ZONES,
  runFightOrThrow,
  savePart,
} from './balance-core';

describe('DES-62 / DES-63 difficulty and coin measurements', () => {
  it('fails clearly when a battle does not finish within 800 steps', () => {
    const s = newGame('T', 'bard');
    const b = startBattle(s, [{ id: 'pigeon', level: 1 }]);
    expect(() => runFightOrThrow(b, s, 'test-group', 7, () => {})).toThrow(/test-group.*7/);
  });

  it('fails clearly when M <= 0 for coin share', () => {
    expect(() => computeCoinShare(0.3, 0, 5, 'test-group')).toThrow(/test-group.*5/);
    expect(() => computeCoinShare(0.3, -10, 5, 'test-group')).toThrow(/test-group.*5/);
  });

  it('computes mid-rest ratio using only the mid tier across the 5 non-Base taverns (DES-63)', () => {
    const level = 5;
    let cSum = 0;
    let rSum = 0;
    let taverns = 0;
    for (const [kind, profile] of Object.entries(REST_PROFILES)) {
      if (kind === BASE_REST_KIND) continue;
      const mid = profile.tiers.find((t) => t.id === 'mid')!;
      cSum += cost(mid.costPerLevel * level);
      rSum += mid.restore.dignity;
      taverns++;
    }
    expect(taverns).toBe(5);
    expect(computeMidRestRatio(level)).toBeCloseTo(cSum / rSum, 8);
    expect(computeCoinShare(0.25, 10, level, 'g')).toBeCloseTo((0.25 * (cSum / rSum)) / 10, 8);
  });

  it('gives the exact same result when a single group is measured alone (DES-61 per-group seeds)', () => {
    const solo = measureDifficulty({ trialsPerClass: 20, matrixTrials: 10, extraTrials: 10, levels: [3], classes: ['bard'] });
    const multi = measureDifficulty({ trialsPerClass: 20, matrixTrials: 10, extraTrials: 10, levels: [1, 3], classes: ['barbarian', 'bard'] });
    expect(solo.levels[3].normal.bard).toEqual(multi.levels[3].normal.bard);
    expect(solo.levels[3].zone.bard).toEqual(multi.levels[3].zone.bard);
    expect(solo.companionMatrix[3].grid.bard).toEqual(multi.companionMatrix[3].grid.bard);
    expect(solo.companionMatrix[3].rowAvg.bard).toEqual(multi.companionMatrix[3].rowAvg.bard);
  }, 120_000);

  it('matches revision 8 reference values within TASK-36 tolerances (including matrix row averages)', () => {
    const res = measureDifficulty();
    savePart('difficulty', res);

    for (const level of DIFFICULTY_LEVELS) {
      const ld = res.levels[level];
      expect(ld.coinSharePct, `coin share L${level}`).toBeGreaterThanOrEqual(REV8_COIN_SHARE[level] - 5);
      expect(ld.coinSharePct, `coin share L${level}`).toBeLessThanOrEqual(REV8_COIN_SHARE[level] + 5);

      for (const cls of HEX) {
        const nw = ld.normal[cls].winPct;
        const dl = ld.normal[cls].dignityLostPct;
        expect(nw, `normal win L${level} ${cls}`).toBeGreaterThanOrEqual(85);
        expect(nw, `normal win L${level} ${cls}`).toBeLessThanOrEqual(100);
        expect(dl, `dignity lost L${level} ${cls}`).toBeGreaterThanOrEqual(13);
        expect(dl, `dignity lost L${level} ${cls}`).toBeLessThanOrEqual(40);

        if (level < 5) {
          const ref = REV8_TUTORIAL_ZONES[level][cls];
          expect(ld.zone[cls].winPct, `zone L${level} ${cls}`).toBeGreaterThanOrEqual(ref - 5);
          expect(ld.zone[cls].winPct, `zone L${level} ${cls}`).toBeLessThanOrEqual(ref + 5);
        } else {
          const refTwo = REV8_TWO_COMP_ZONES[level][cls];
          expect(ld.zone[cls].winPct, `zone 2-comp L${level} ${cls}`).toBeGreaterThanOrEqual(refTwo - 5);
          expect(ld.zone[cls].winPct, `zone 2-comp L${level} ${cls}`).toBeLessThanOrEqual(refTwo + 5);

          const refTut = REV8_TUTORIAL_ZONES[level][cls];
          expect(ld.tutorialSolo!.zone[cls].winPct, `zone tutorial L${level} ${cls}`).toBeGreaterThanOrEqual(refTut - 5);
          expect(ld.tutorialSolo!.zone[cls].winPct, `zone tutorial L${level} ${cls}`).toBeLessThanOrEqual(refTut + 5);
        }
      }
    }

    for (const level of COMPANION_MATRIX_LEVELS) {
      for (const cls of HEX) {
        const refAvg = REV8_MATRIX_ROW_AVG[level][cls];
        expect(res.companionMatrix[level].rowAvg[cls], `matrix rowAvg L${level} ${cls}`).toBeGreaterThanOrEqual(refAvg - 5);
        expect(res.companionMatrix[level].rowAvg[cls], `matrix rowAvg L${level} ${cls}`).toBeLessThanOrEqual(refAvg + 5);
      }
    }
  }, 900_000);
});
