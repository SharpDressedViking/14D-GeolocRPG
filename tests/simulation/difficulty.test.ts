import { describe, expect, it } from 'vitest';
import { startBattle } from '../../src/combat';
import { HEX } from '../../src/data/talents';
import { newGame } from '../../src/state';
import {
  computeCoinShare,
  DIFFICULTY_LEVELS,
  measureDifficulty,
  REV8_COIN_SHARE,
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

  it('matches revision 8 reference values within TASK-36 tolerances', () => {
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
  }, 300_000);
});
