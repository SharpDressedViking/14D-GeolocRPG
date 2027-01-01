import { describe, expect, it } from 'vitest';
import {
  costMult,
  createCharacter,
  initiative,
  priceMult,
  questCoinMult,
  scaleMult,
  socialBonus,
  xpToNext,
} from '../../src/character';
import { STAT, STATS, STAT_PIVOT } from '../../src/data/stats';

function withStat(id: keyof typeof STATS, value: number, level = 1) {
  const c = createCharacter('Test', 'barbarian', level);
  c.attrs[id] = value;
  c.talents = [];
  return c;
}

describe('DES-17 stats and XP', () => {
  it('scalePct is 2.5% per point from pivot', () => {
    expect(STAT.scalePct).toBe(0.025);
    expect(scaleMult(withStat('audacity', STAT_PIVOT + 4), 'audacity')).toBeCloseTo(1.1, 6);
    expect(scaleMult(withStat('audacity', STAT_PIVOT), 'audacity')).toBe(1);
  });

  it('initPer is 4 and initBase is 30; Reflexes 5 gives initiative 50 at level 1', () => {
    expect(STAT.initPer).toBe(4);
    expect(STAT.initBase).toBe(30);
    expect(initiative(withStat('reflexes', 5, 1))).toBe(52); // 30 + 4*5 + 2*1
    expect(initiative(withStat('reflexes', 5, 0))).toBe(50); // 30 + 4*5 = 50
    expect(initiative(withStat('reflexes', 10, 1))).toBe(72); // 30 + 4*10 + 2*1
  });

  it('costPct is 2.5% per point and maxCostCut caps discount at 50%', () => {
    expect(STAT.costPct).toBe(0.025);
    expect(STAT.maxCostCut).toBe(0.5);
    expect(costMult(withStat('bureaucratese', STAT_PIVOT + 4))).toBeCloseTo(0.9, 6);
    expect(costMult(withStat('bureaucratese', STAT_PIVOT + 30))).toBe(0.5);
  });

  it('questPct is 3% per point', () => {
    expect(STAT.questPct).toBe(0.03);
    expect(questCoinMult(withStat('bureaucratese', STAT_PIVOT + 5))).toBeCloseTo(1.15, 6);
  });

  it('socialPer is 3% per point and maxSocial caps bonus at 60%', () => {
    expect(STAT.socialPer).toBe(0.03);
    expect(STAT.maxSocial).toBe(0.6);
    expect(socialBonus(withStat('smallTalk', STAT_PIVOT + 5))).toBeCloseTo(0.15, 6);
    expect(socialBonus(withStat('smallTalk', STAT_PIVOT + 30))).toBe(0.6);
  });

  it('discountPer is 1.5% per point and maxDiscount stays 30%', () => {
    expect(STAT.discountPer).toBe(0.015);
    expect(STAT.maxDiscount).toBe(0.3);
    expect(priceMult(withStat('smallTalk', STAT_PIVOT + 4))).toBeCloseTo(0.94, 6);
    expect(priceMult(withStat('smallTalk', STAT_PIVOT + 30))).toBeCloseTo(0.7, 6);
  });

  it('xpToNext uses base 70 and slowdown 1.15 below level 10, and 17/0.6/8.85 from level 10 onward', () => {
    expect(xpToNext(1)).toBe(Math.round((70 * 1.15) / 10) * 10);
    expect(xpToNext(2)).toBe(Math.round(((70 + 23) * 1.15) / 10) * 10);
    expect(xpToNext(9)).toBe(Math.round(((70 + 23 * 64) * 1.15) / 10) * 10);
    // Level 10 starts the second curve: (17 + 0.6 * (L - 9)) * 8.85 * (L + 1) * 1.15
    expect(xpToNext(10)).toBe(Math.round(((17 + 0.6 * 1) * 8.85 * 11 * 1.15) / 10) * 10);
    expect(xpToNext(20)).toBe(Math.round(((17 + 0.6 * 11) * 8.85 * 21 * 1.15) / 10) * 10);
    expect(xpToNext(32)).toBe(Math.round(((17 + 0.6 * 23) * 8.85 * 33 * 1.15) / 10) * 10);
  });

  it('STATS effect strings reflect STAT constants', () => {
    expect(STATS.audacity.effects[0]).toContain(`${+(STAT.scalePct * 100).toFixed(2)}%`);
    expect(STATS.audacity.effects[1]).toContain(`+${STAT.caffeinePer}`);
    expect(STATS.reflexes.effects[1]).toContain(`${+(STAT.dodgePer * 100).toFixed(2)}%`);
    expect(STATS.thickSkin.effects[0]).toContain(`+${STAT.dignityPer}`);
    expect(STATS.thickSkin.effects[1]).toContain(`${+(STAT.armorPct * 100).toFixed(2)}%`);
    expect(STATS.bureaucratese.effects[0]).toContain(`${+(STAT.scalePct * 100).toFixed(2)}%`);
    expect(STATS.bureaucratese.effects[1]).toContain(`${+(STAT.costPct * 100).toFixed(2)}%`);
    expect(STATS.streetSmarts.effects[0]).toContain(`+${STAT.patiencePer}`);
    expect(STATS.streetSmarts.effects[1]).toContain(`${+(STAT.scalePct * 100).toFixed(2)}%`);
    expect(STATS.streetSmarts.effects[1]).toContain(`${+(STAT.resistPer * 100).toFixed(2)}%`);
    expect(STATS.streetSmarts.effects[2]).toContain(`${+(STAT.critPer * 100).toFixed(2)}%`);
    expect(STATS.smallTalk.effects[0]).toContain(`${+(STAT.socialPer * 100).toFixed(2)}%`);
    expect(STATS.smallTalk.effects[1]).toContain(`${+(STAT.discountPer * 100).toFixed(2)}%`);
  });
});
