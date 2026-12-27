import { describe, expect, it } from 'vitest';
import {
  BALANCE_JSON_PATH,
  evaluateBalanceReport,
  loadBalanceJson,
  loadMergedReport,
  saveBalanceJson,
  type BalanceReport,
} from './balance-core';

describe('DES-65 balance report and comparison', () => {
  it('marks out-of-target metrics and computes diffs against a previous report', () => {
    const prev: BalanceReport = {
      pace: { trialsPerLevel: 20000, level1: 6.0, level9: 21.0, total: 775, perLevel: {} },
      builds: {
        trialsPerLevel: 4000,
        pureAt12Pct: 70.0,
        threePlusAt21Pct: 1.3,
        pureAt12ByClass: { barbarian: 70, rogue: 70, cleric: 70, bard: 70, wizard: 70, warrior: 70 },
        threePlusAt21ByClass: { barbarian: 1, rogue: 1, cleric: 1, bard: 1, wizard: 1, warrior: 1 },
      },
    };
    const curr: BalanceReport = {
      pace: { trialsPerLevel: 20000, level1: 7.0, level9: 21.5, total: 780, perLevel: {} },
      builds: {
        trialsPerLevel: 4000,
        pureAt12Pct: 60.0,
        threePlusAt21Pct: 2.5,
        pureAt12ByClass: { barbarian: 60, rogue: 60, cleric: 60, bard: 60, wizard: 60, warrior: 60 },
        threePlusAt21ByClass: { barbarian: 2.5, rogue: 2.5, cleric: 2.5, bard: 2.5, wizard: 2.5, warrior: 2.5 },
      },
    };

    const ev = evaluateBalanceReport(curr, prev);
    expect(ev.hasPrevious).toBe(true);
    expect(ev.outOfTarget.map((m) => m.key)).toEqual(['pace.level1', 'builds.pure12', 'builds.three21']);
    expect(ev.outOfTarget[0].diff).toBeCloseTo(1.0, 6);
    expect(ev.text).toContain('[OUT]');
  });

  it('says clearly when no previous balance.json is available', () => {
    const curr: BalanceReport = {
      pace: { trialsPerLevel: 20000, level1: 7.0, level9: 21.5, total: 780, perLevel: {} },
    };
    const ev = evaluateBalanceReport(curr, null);
    expect(ev.hasPrevious).toBe(false);
    expect(ev.text).toContain('missing');
  });

  it('writes balance.json from simulation parts and prints the report (out-of-target does not fail)', () => {
    const merged = loadMergedReport();
    const previous = loadBalanceJson(BALANCE_JSON_PATH);
    const ev = evaluateBalanceReport(merged, previous);
    // Out-of-target metrics are reported, not fatal (DES-65).
    saveBalanceJson(merged, BALANCE_JSON_PATH);
    console.log(ev.text);
    expect(ev.metrics.length).toBeGreaterThan(0);
  });
});
