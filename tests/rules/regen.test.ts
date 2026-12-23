import { describe, expect, it } from 'vitest';
import { createCharacter, maxStats } from '../../src/character';
import { HUMILIATION_RECOVERY, newGame, REGEN_PER_MIN, tick } from '../../src/state';
import { isZoneRunning, startZoneRun } from '../../src/zones';
import type { Zone } from '../../src/types';

const MIN = 60_000;

describe('DES-37 / INV-4 regen tick', () => {
  it('blocks resource changes when blocked is true (combat or running zone) and advances lastRegenAt', () => {
    const s = newGame('Alex', 'warrior');
    const now = s.lastRegenAt;
    const m = maxStats(s.player);
    s.player.cur.dignity = m.dignity * 0.5;
    s.player.cur.caffeine = m.caffeine * 0.2;
    s.player.cur.patience = m.patience * 0.3;

    const before = { ...s.player.cur };
    tick(s, now + 30 * MIN, true);

    expect(s.player.cur).toEqual(before);
    expect(s.lastRegenAt).toBe(now + 30 * MIN);

    // Also verify running zone drives isZoneRunning -> blocked = true
    const z: Zone = {
      id: 'z1', name: 'Test', theme: 'park', lat: 45, lon: 9, found: true, wave: 0, cleared: false,
    };
    startZoneRun(z);
    s.zones.list.push(z);
    expect(isZoneRunning(s)).toBe(true);
    tick(s, now + 60 * MIN, isZoneRunning(s));
    expect(s.player.cur).toEqual(before);
    expect(s.lastRegenAt).toBe(now + 60 * MIN);
  });

  it('produces the same result in one step as in 100 steps', () => {
    const s1 = newGame('Alex', 'warrior');
    const s2 = newGame('Alex', 'warrior');
    const t0 = s1.lastRegenAt;
    s2.lastRegenAt = t0;

    for (const s of [s1, s2]) {
      const m = maxStats(s.player);
      s.player.cur.dignity = m.dignity * 0.2;
      s.player.cur.caffeine = m.caffeine * 0.1;
      s.player.cur.patience = m.patience * 0.15;
    }

    const total = 45 * MIN;
    tick(s1, t0 + total, false);
    for (let i = 1; i <= 100; i++) {
      tick(s2, t0 + (total * i) / 100, false);
    }

    expect(s1.player.cur.dignity).toBeCloseTo(s2.player.cur.dignity, 8);
    expect(s1.player.cur.caffeine).toBeCloseTo(s2.player.cur.caffeine, 8);
    expect(s1.player.cur.patience).toBeCloseTo(s2.player.cur.patience, 8);
    expect(s1.lastRegenAt).toBe(s2.lastRegenAt);
  });

  it('regenerates during Humiliated and splits when humiliatedUntil falls mid-interval', () => {
    const s = newGame('Alex', 'warrior');
    const t0 = s.lastRegenAt;
    const m = maxStats(s.player);
    s.player.cur.dignity = 0;
    s.player.cur.caffeine = 0;
    s.player.cur.patience = 0;
    s.humiliatedUntil = t0 + 10 * MIN;

    // First check while still Humiliated: regen applies (caffeine & patience & dignity increase)
    tick(s, t0 + 5 * MIN, false);
    expect(s.humiliatedUntil).toBe(t0 + 10 * MIN);
    expect(s.player.cur.dignity).toBeCloseTo(m.dignity * REGEN_PER_MIN.dignity * 5, 6);
    expect(s.player.cur.caffeine).toBeCloseTo(m.caffeine * REGEN_PER_MIN.caffeine * 5, 6);

    // Now jump past humiliatedUntil (5 min left of humiliation + 10 min after)
    tick(s, t0 + 20 * MIN, false);
    expect(s.humiliatedUntil).toBeNull();
    expect(s.log.some((l) => l.includes('Dignity'))).toBe(true);

    // At split (10 min): dignity was 10 * 0.005 * m = 5% m, raised to round(10% m), then +10 min regen
    const atRecovery = Math.max(
      m.dignity * REGEN_PER_MIN.dignity * 10,
      Math.round(m.dignity * HUMILIATION_RECOVERY),
    );
    const expectedDignity = Math.min(m.dignity, atRecovery + m.dignity * REGEN_PER_MIN.dignity * 10);
    expect(s.player.cur.dignity).toBeCloseTo(expectedDignity, 6);
    expect(s.player.cur.caffeine).toBeCloseTo(Math.min(m.caffeine, m.caffeine * REGEN_PER_MIN.caffeine * 20), 6);
    expect(s.lastRegenAt).toBe(t0 + 20 * MIN);
  });

  it('handles negative or zero elapsed time by advancing lastRegenAt without changing resources', () => {
    const s = newGame('Alex', 'warrior');
    const t0 = s.lastRegenAt;
    const m = maxStats(s.player);
    s.player.cur.dignity = m.dignity * 0.5;
    const before = { ...s.player.cur };

    tick(s, t0, false);
    expect(s.player.cur).toEqual(before);
    expect(s.lastRegenAt).toBe(t0);

    tick(s, t0 - 10 * MIN, false);
    expect(s.player.cur).toEqual(before);
    expect(s.lastRegenAt).toBe(t0 - 10 * MIN);
  });

  it('regenerates party companions but excludes companions in reserve (depot)', () => {
    const s = newGame('Alex', 'warrior');
    const t0 = s.lastRegenAt;
    const active = createCharacter('Sam', 'rogue');
    const reserved = createCharacter('Pat', 'cleric');
    active.cur.caffeine = 0;
    reserved.cur.caffeine = 0;
    s.companions.push(active);
    s.reserve.push(reserved);

    tick(s, t0 + 20 * MIN, false);

    expect(active.cur.caffeine).toBeGreaterThan(0);
    expect(reserved.cur.caffeine).toBe(0);
  });
});
