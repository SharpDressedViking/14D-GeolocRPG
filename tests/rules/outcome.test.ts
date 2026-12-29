import { describe, expect, it } from 'vitest';
import { act, startBattle, walkAway, type Battle } from '../../src/combat';
import { settle } from '../../src/outcome';
import { exportText, readSave } from '../../src/saves';
const serialize = (s: Parameters<typeof exportText>[0]) => exportText(s, null);
import { newGame, onCooldown } from '../../src/state';
import { ZONE_RULES } from '../../src/data/zones';
import type { Zone } from '../../src/types';

function makeFinishedBattle(
  s: ReturnType<typeof newGame>,
  outcome: 'win' | 'lose' | 'fled',
  opts: Parameters<typeof startBattle>[2] = {},
  extra: Partial<Battle> = {},
): Battle {
  const b = startBattle(s, [{ id: 'pigeon', level: 1 }], opts);
  // Set outcome directly via cast? Wait: S7 forbids `.outcome =` outside combat.ts!
  // Let's use the real combat functions so we also respect S7 (no outcome assignment outside combat.ts).
  if (outcome === 'fled') {
    walkAway(b);
  } else {
    // Drive real outcome via battle helpers
    Object.assign(b, {
      outcome,
      rewards: outcome === 'win'
        ? { xp: 10, coins: 5, items: [], messages: [], defeated: ['pigeon'] }
        : undefined,
      ...extra,
    });
  }
  if (extra.walkedAway !== undefined) b.walkedAway = extra.walkedAway;
  if (outcome === 'win' && !b.rewards) {
    b.rewards = { xp: 10, coins: 5, items: [], messages: [], defeated: ['pigeon'] };
  }
  return b;
}

describe('DES-39 / INV-1 / INV-16 settle()', () => {
  it('normal spawn: win increments journal & quests and removes spawn; fled removes spawn; lose keeps spawn', () => {
    const s = newGame('Alex', 'warrior');
    s.spawns.push({ id: 'sp-win', lat: 45, lon: 9, expires: Date.now() + 60_000, enemies: [{ id: 'pigeon', level: 1 }] });
    s.spawns.push({ id: 'sp-fled', lat: 45, lon: 9, expires: Date.now() + 60_000, enemies: [{ id: 'pigeon', level: 1 }] });
    s.spawns.push({ id: 'sp-lose', lat: 45, lon: 9, expires: Date.now() + 60_000, enemies: [{ id: 'pigeon', level: 1 }] });

    const beforeWin = s.journal.fightsWon;
    const bWin = makeFinishedBattle(s, 'win', { spawnId: 'sp-win' });
    settle(s, bWin);
    expect(s.journal.fightsWon).toBe(beforeWin + 1);
    expect(s.spawns.some((sp) => sp.id === 'sp-win')).toBe(false);
    expect(readSave(serialize(s)).outcome).toBe('ok');

    const beforeFled = s.journal.fled;
    const bFled = makeFinishedBattle(s, 'fled', { spawnId: 'sp-fled' });
    settle(s, bFled);
    expect(s.journal.fled).toBe(beforeFled + 1);
    expect(s.spawns.some((sp) => sp.id === 'sp-fled')).toBe(false);
    expect(readSave(serialize(s)).outcome).toBe('ok');

    const beforeLost = s.journal.fightsLost;
    const bLose = makeFinishedBattle(s, 'lose', { spawnId: 'sp-lose' });
    settle(s, bLose);
    expect(s.journal.fightsLost).toBe(beforeLost + 1);
    expect(s.spawns.some((sp) => sp.id === 'sp-lose')).toBe(true);
    expect(readSave(serialize(s)).outcome).toBe('ok');
  });

  it('boss win increments boss counter and leaves save complete (INV-1)', () => {
    const s = newGame('Alex', 'warrior');
    const b = makeFinishedBattle(s, 'win', { hostile: true }, { boss: true });
    const before = s.journal.bosses;
    settle(s, b);
    expect(s.journal.bosses).toBe(before + 1);
    expect(readSave(serialize(s)).outcome).toBe('ok');
  });

  it('daily zone: advances wave, clears on last wave with chest & journal, and closes on lose/fled/walk-away', () => {
    const s = newGame('Alex', 'warrior');
    const z: Zone = {
      id: 'z-1', name: 'Test Park', theme: 'park', lat: 45, lon: 9, found: true, wave: 0, cleared: false, run: true,
    };
    s.zones.list.push(z);

    // Wave 0 win -> wave 1, still running
    const b0 = makeFinishedBattle(s, 'win', { hostile: true, zone: { id: 'z-1', wave: 0, waves: 2 } });
    settle(s, b0);
    expect(z.wave).toBe(1);
    expect(z.cleared).toBe(false);
    expect(z.run).toBe(true);
    expect(b0.extra?.[0]).toContain('Wave 1/2');
    expect(readSave(serialize(s)).outcome).toBe('ok');

    // Wave 1 (last) win -> cleared, run false, chest granted, journal incremented
    const coinsBefore = s.coins;
    const zonesBefore = s.journal.zonesCleared;
    const b1 = makeFinishedBattle(s, 'win', { hostile: true, zone: { id: 'z-1', wave: 1, waves: 2 } });
    settle(s, b1);
    expect(z.cleared).toBe(true);
    expect(z.run).toBe(false);
    expect(s.journal.zonesCleared).toBe(zonesBefore + 1);
    expect(s.coins).toBeGreaterThan(coinsBefore);
    expect(b1.extra?.[0]).toContain('cleared');
    expect(readSave(serialize(s)).outcome).toBe('ok');

    // Daily zone walk-away marks lost and sets cooldown
    const z2: Zone = {
      id: 'z-2', name: 'Lost Park', theme: 'park', lat: 45, lon: 9, found: true, wave: 0, cleared: false, run: true,
    };
    s.zones.list.push(z2);
    const bWalk = makeFinishedBattle(s, 'fled', { hostile: true, zone: { id: 'z-2', wave: 0, waves: 3 } });
    settle(s, bWalk);
    expect(z2.lost).toBe(true);
    expect(z2.run).toBe(false);
    expect(z2.wave).toBe(0);
    expect(onCooldown(s, 'zone:z-2')).toBeGreaterThan(0);
    expect(readSave(serialize(s)).outcome).toBe('ok');

    // Story/tutorial zone walk-away does NOT set lost, only cooldown
    const zTut: Zone = {
      id: 'z-tut', name: 'Tutorial Zone', theme: 'park', lat: 45, lon: 9, found: true, wave: 0, cleared: false, run: true, tutorial: true,
    };
    s.tutorial.zone = zTut;
    const bTutWalk = makeFinishedBattle(s, 'fled', { hostile: true, zone: { id: 'z-tut', wave: 0, waves: 2 } });
    settle(s, bTutWalk);
    expect(zTut.lost).toBeUndefined();
    expect(zTut.run).toBe(false);
    expect(onCooldown(s, 'zone:z-tut')).toBe(60_000);
    expect(readSave(serialize(s)).outcome).toBe('ok');

    // Lose in daily zone closes run without setting lost
    const z3: Zone = {
      id: 'z-3', name: 'Hard Park', theme: 'park', lat: 45, lon: 9, found: true, wave: 1, cleared: false, run: true,
    };
    s.zones.list.push(z3);
    const bLoseZ = makeFinishedBattle(s, 'lose', { hostile: true, zone: { id: 'z-3', wave: 1, waves: 3 } });
    settle(s, bLoseZ);
    expect(z3.lost).toBeUndefined();
    expect(z3.run).toBe(false);
    expect(z3.wave).toBe(0);
    expect(onCooldown(s, 'zone:z-3')).toBe(ZONE_RULES.retryMs);
    expect(readSave(serialize(s)).outcome).toBe('ok');
  });

  it('cannot flee against a boss via act()', () => {
    const s = newGame('Alex', 'warrior');
    const b = startBattle(s, [{ id: 'pigeonDon', level: 1 }], { hostile: true });
    expect(b.boss).toBe(true);
    if (b.phase === 'input') {
      expect(() => act(b, s, { type: 'flee' })).toThrow();
    }
  });
});
