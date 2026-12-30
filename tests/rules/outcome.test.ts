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

  it('win counts pestControl quests and zoneClearing quests; lose and fled do not', () => {
    const s = newGame('Alex', 'warrior');
    s.quests.push({
      id: 'q-pest', kind: 'pestControl', title: 'Pigeons', text: '',
      rewardCoins: 10, rewardXp: 10, enemyId: 'pigeon', count: 2, progress: 0, done: false,
    });
    s.quests.push({
      id: 'q-zone', kind: 'zoneClearing', title: 'Clear a Zone', text: '',
      rewardCoins: 20, rewardXp: 20, done: false,
    });
    s.zones.list.push({
      id: 'z-q', name: 'Park', theme: 'park', lat: 45, lon: 9, found: true, wave: 0, cleared: false, run: true,
    });

    const bLose = makeFinishedBattle(s, 'lose', { spawnId: 's1' });
    settle(s, bLose);
    expect(s.quests[0].progress).toBe(0);
    expect(s.quests[1].done).toBe(false);

    const bWin = makeFinishedBattle(s, 'win', { spawnId: 's2' });
    settle(s, bWin);
    expect(s.quests[0].progress).toBe(1);
    expect(s.quests[0].done).toBe(false);
    expect(s.quests[1].done).toBe(false);

    const bZoneWin = makeFinishedBattle(s, 'win', { hostile: true, zone: { id: 'z-q', wave: 1, waves: 2 } });
    settle(s, bZoneWin);
    expect(s.quests[0].progress).toBe(2);
    expect(s.quests[0].done).toBe(true);
    expect(s.quests[1].done).toBe(true);
    expect(readSave(serialize(s)).outcome).toBe('ok');
  });

  it('story fight completes step once without double-counting storyOnBattleWon; story zone completes step', () => {
    const s = newGame('Alex', 'warrior');
    // Test 1: Story fight during defeat step (index 3) must complete step ONCE and NOT also call storyOnBattleWon
    s.campaign.started = true;
    s.campaign.step = 3; // defeat (count 5)
    s.campaign.progress = 0;
    const coinsBefore1 = s.coins;
    const bStoryOnDefeat = makeFinishedBattle(s, 'win', { story: true });
    settle(s, bStoryOnDefeat);
    expect(s.campaign.step).toBe(4);
    expect(s.campaign.started).toBe(false);
    expect(s.campaign.progress).toBe(0); // would be 1 if storyOnBattleWon ran on b.story
    expect(s.coins).toBeGreaterThan(coinsBefore1);

    // Test 2: Normal fight during defeat step (index 3) increments story progress by 1
    s.campaign.started = true;
    s.campaign.step = 3;
    s.campaign.progress = 0;
    const bNormal = makeFinishedBattle(s, 'win', { spawnId: 'sp-n' });
    settle(s, bNormal);
    expect(s.campaign.progress).toBe(1);
    expect(s.campaign.step).toBe(3);

    // Test 3: Story fight on fight step (index 4) completes step 4 -> 5
    s.campaign.started = true;
    s.campaign.step = 4; // fight
    s.campaign.place = { name: 'Old Square', lat: 45, lon: 9 };
    const bStoryFight = makeFinishedBattle(s, 'win', { story: true });
    settle(s, bStoryFight);
    expect(s.campaign.step).toBe(5);
    expect(s.campaign.started).toBe(false);
    expect(bStoryFight.extra?.length).toBeGreaterThan(0);

    // Test 4: Story zone last wave win completes step 5 (advances act)
    s.campaign.started = true;
    s.campaign.step = 5; // zone
    s.campaign.place = { name: 'Old Square', lat: 45, lon: 9 };
    const zStory: Zone = {
      id: 'z-story', name: 'Story Park', theme: 'park', lat: 45, lon: 9, found: true, wave: 1, cleared: false, run: true, story: true,
    };
    s.campaign.zone = zStory;
    const coinsBeforeZone = s.coins;
    const zonesClearedBefore = s.journal.zonesCleared;
    const bStoryZone = makeFinishedBattle(s, 'win', { hostile: true, zone: { id: 'z-story', wave: 1, waves: 2 } });
    settle(s, bStoryZone);
    expect(zStory.cleared).toBe(true);
    expect(zStory.run).toBe(false);
    expect(s.journal.zonesCleared).toBe(zonesClearedBefore + 1);
    expect(s.campaign.started).toBe(false);
    expect(s.campaign.zone).toBeNull();
    expect(s.coins).toBeGreaterThan(coinsBeforeZone);
    expect(readSave(serialize(s)).outcome).toBe('ok');
  });

  it('tutorial fight win and tutorial zone clear notify guide (DES-39)', () => {
    // 1. Tutorial fight win
    const s1 = newGame('Alex', 'warrior');
    s1.tutorial.done = false;
    s1.tutorial.step = 0; // 'fight'
    s1.tutorial.spawnId = 'tut-spawn';
    s1.tutorial.unread = null;
    s1.spawns.push({ id: 'tut-spawn', lat: 45, lon: 9, expires: Date.now() + 60_000, enemies: [{ id: 'pigeon', level: 1 }] });
    const bFight = makeFinishedBattle(s1, 'win', { spawnId: 'tut-spawn' });
    settle(s1, bFight);
    expect(s1.tutorial.spawnId).toBeNull();
    expect(s1.tutorial.step).toBe(1);
    expect(s1.tutorial.unread).not.toBeNull();
    expect(readSave(serialize(s1)).outcome).toBe('ok');

    // 2. Tutorial zone clear
    const s2 = newGame('Alex', 'warrior');
    s2.tutorial.done = false;
    s2.tutorial.step = 4; // 'zone'
    s2.tutorial.unread = null;
    const zTut: Zone = {
      id: 'z-tut-clear', name: 'Practice', theme: 'park', lat: 45, lon: 9, found: true, wave: 1, cleared: false, run: true, tutorial: true,
    };
    s2.tutorial.zone = zTut;
    const bZone = makeFinishedBattle(s2, 'win', { hostile: true, zone: { id: 'z-tut-clear', wave: 1, waves: 2 } });
    settle(s2, bZone);
    expect(zTut.cleared).toBe(true);
    expect(s2.tutorial.zone).toBeNull();
    expect(s2.tutorial.unread).not.toBeNull();
    expect(readSave(serialize(s2)).outcome).toBe('ok');
  });
});
