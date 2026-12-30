import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HEX } from '../../src/data/talents';
import {
  BALANCE_JSON_PATH,
  clearParts,
  evaluateBalanceReport,
  EXPECTED_PARTS,
  loadBalanceJsonWithStatus,
  loadMergedReport,
  saveBalanceJson,
  savePart,
  type BalanceReport,
  type DifficultyResult,
  type GroupStats,
} from './balance-core';

function gs(winPct: number, dignityLostPct = 25): GroupStats {
  return { trials: 1000, wins: Math.round(winPct * 10), winPct, dignityLostPct, avgCoinsDelta: 10 };
}

function makeSampleDifficulty(overrides?: { normalWin?: number; coinShare?: number; spread?: number }): DifficultyResult {
  const byClass = (w: number, d = 25) =>
    Object.fromEntries(HEX.map((c) => [c, gs(w, d)])) as Record<(typeof HEX)[number], GroupStats>;
  return {
    trialsPerClass: 1000,
    levels: {
      1: {
        level: 1,
        normal: byClass(overrides?.normalWin ?? 94),
        zone: byClass(82),
        zoneSpreadPts: overrides?.spread ?? 10,
        coinSharePct: overrides?.coinShare ?? 55,
      },
    },
    companionMatrix: {},
    fourMember: {},
    committeeChair: {},
  };
}

describe('DES-65 balance report and comparison', () => {
  it('marks out-of-target metrics for difficulty, coins, pace, and builds and computes diffs for all metrics', () => {
    const prev: BalanceReport = {
      difficulty: makeSampleDifficulty({ normalWin: 95, coinShare: 50, spread: 10 }),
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
      difficulty: makeSampleDifficulty({ normalWin: 88, coinShare: 75, spread: 22 }),
      pace: { trialsPerLevel: 20000, level1: 7.0, level9: 21.5, total: 780, perLevel: {} },
      builds: {
        trialsPerLevel: 4000,
        pureAt12Pct: 60.0,
        threePlusAt21Pct: 2.5,
        pureAt12ByClass: { barbarian: 60, rogue: 60, cleric: 60, bard: 60, wizard: 60, warrior: 60 },
        threePlusAt21ByClass: { barbarian: 2.5, rogue: 2.5, cleric: 2.5, bard: 2.5, wizard: 2.5, warrior: 2.5 },
      },
    };

    const ev = evaluateBalanceReport(curr, prev, 'present');
    expect(ev.hasPrevious).toBe(true);
    expect(ev.missingParts).toEqual([]);
    expect(ev.outOfTarget.map((m) => m.key)).toContain('L1.barbarian.normalWin');
    expect(ev.outOfTarget.map((m) => m.key)).toContain('L1.zoneSpread');
    expect(ev.outOfTarget.map((m) => m.key)).toContain('L1.coinShare');
    expect(ev.outOfTarget.map((m) => m.key)).toContain('pace.level1');
    expect(ev.outOfTarget.map((m) => m.key)).toContain('builds.pure12');
    expect(ev.outOfTarget.map((m) => m.key)).toContain('builds.three21');
    // Diff shown for BOTH out-of-target and in-target metrics (R7/R-8)
    expect(ev.text).toContain('[OUT]');
    expect(ev.text).toContain('L9: 21.50 (diff +0.5)');
    expect(ev.text).toContain('Total 1->33: 780.0 (diff +5.0)');
  });

  it('distinguishes missing vs unreadable previous balance.json and names missing parts', () => {
    const curr: BalanceReport = {
      pace: { trialsPerLevel: 20000, level1: 7.0, level9: 21.5, total: 780, perLevel: {} },
    };
    const evMissing = evaluateBalanceReport(curr, null, 'missing');
    expect(evMissing.hasPrevious).toBe(false);
    expect(evMissing.text).toContain('missing');
    expect(evMissing.missingParts).toEqual(['difficulty', 'builds']);
    expect(evMissing.text).toContain('MISSING parts: difficulty, builds');

    const tmp = mkdtempSync(join(tmpdir(), 'uq-bal-'));
    try {
      const badPath = join(tmp, 'balance.json');
      writeFileSync(badPath, '{not json', 'utf-8');
      const loaded = loadBalanceJsonWithStatus(badPath);
      expect(loaded.status).toBe('unreadable');
      const evBad = evaluateBalanceReport(curr, loaded.report, loaded.status);
      expect(evBad.text).toContain('unreadable');

      const emptyPath = join(tmp, 'empty.json');
      writeFileSync(emptyPath, '', 'utf-8');
      expect(loadBalanceJsonWithStatus(emptyPath).status).toBe('unreadable');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('clearParts removes stale parts so missing measurements are never substituted', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'uq-parts-'));
    try {
      savePart('difficulty', makeSampleDifficulty(), tmp);
      savePart('pace', { trialsPerLevel: 1, level1: 6, level9: 22, total: 780, perLevel: {} }, tmp);
      clearParts(tmp);
      const merged = loadMergedReport(tmp);
      expect(merged).toEqual({});
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('writes balance.json with all three parts and prints the report (out-of-target does not fail)', () => {
    const merged = loadMergedReport();
    const { status, report: previous } = loadBalanceJsonWithStatus(BALANCE_JSON_PATH);
    const ev = evaluateBalanceReport(merged, previous, status);
    // Out-of-target metrics are reported, not fatal (DES-65).
    saveBalanceJson(merged, BALANCE_JSON_PATH);
    console.log(ev.text);

    expect(ev.missingParts, `missing parts in merged report: ${ev.missingParts.join(', ')}`).toEqual([]);
    for (const part of EXPECTED_PARTS) {
      expect(merged[part], `merged report missing ${part}`).toBeDefined();
    }
    expect(existsSync(BALANCE_JSON_PATH)).toBe(true);
    const written = JSON.parse(readFileSync(BALANCE_JSON_PATH, 'utf-8')) as BalanceReport;
    expect(written.difficulty).toBeDefined();
    expect(written.pace).toBeDefined();
    expect(written.builds).toBeDefined();
    expect(ev.metrics.length).toBeGreaterThanOrEqual(149);
  });
});
