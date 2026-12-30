import { describe, expect, it } from 'vitest';
import { createCharacter } from '../../src/character';
import { startBattle, walkAway } from '../../src/combat';
import { ZONE_RULES } from '../../src/data/zones';
import { settle } from '../../src/outcome';
import { newGame, onCooldown } from '../../src/state';
import type { Zone } from '../../src/types';
import { abandonZone, closeInterruptedZones, isZoneRunning, startZoneRun, updateZones } from '../../src/zones';
import { localDay } from '../../src/walk';

function makeZone(overrides: Partial<Zone> = {}): Zone {
  return {
    id: 'z-test',
    name: 'Test Zone',
    theme: 'park',
    lat: 45.0,
    lon: 9.0,
    found: false,
    wave: 0,
    cleared: false,
    ...overrides,
  };
}

describe('DES-41 zone lifecycle', () => {
  it('reveals hidden daily zone when player comes within 200 m', () => {
    const s = newGame('Alex', 'warrior');
    const now = Date.now();
    s.zones.day = localDay(now);
    const z = makeZone({ id: 'daily-1', found: false, lat: 45.0, lon: 9.0 });
    s.zones.list.push(z);

    // ~500 m away -> stays hidden
    const far = updateZones(s, { lat: 45.005, lon: 9.0 }, [], false, now);
    expect(z.found).toBe(false);
    expect(far.revealed).toHaveLength(0);

    // ~100 m away -> revealed
    const near = updateZones(s, { lat: 45.0009, lon: 9.0 }, [], false, now);
    expect(z.found).toBe(true);
    expect(near.revealed).toEqual([z]);
  });

  it('sets run true from the first wave (wave 0) and detects running zones across daily, story, and tutorial', () => {
    const s = newGame('Alex', 'warrior');
    const daily = makeZone({ id: 'd1', found: true });
    s.zones.list.push(daily);
    expect(isZoneRunning(s)).toBe(false);

    startZoneRun(daily);
    expect(daily.run).toBe(true);
    expect(daily.wave).toBe(0);
    expect(isZoneRunning(s)).toBe(true);

    daily.run = false;
    const story = makeZone({ id: 's1', found: true, story: true });
    s.campaign.zone = story;
    startZoneRun(story);
    expect(isZoneRunning(s)).toBe(true);

    story.run = false;
    const tut = makeZone({ id: 't1', found: true, tutorial: true });
    s.tutorial.zone = tut;
    startZoneRun(tut);
    expect(isZoneRunning(s)).toBe(true);
  });

  it('abandonZone clears run and wave and sets 30 min cooldown for daily/story and 1 min for tutorial', () => {
    const s = newGame('Alex', 'warrior');
    const now = Date.now();
    const daily = makeZone({ id: 'd1', found: true, run: true, wave: 2 });
    const story = makeZone({ id: 's1', found: true, story: true, run: true, wave: 1 });
    const tut = makeZone({ id: 't1', found: true, tutorial: true, run: true, wave: 0 });

    abandonZone(s, daily, now);
    expect(daily.run).toBe(false);
    expect(daily.wave).toBe(0);
    expect(onCooldown(s, 'zone:d1', now)).toBe(ZONE_RULES.retryMs);
    expect(onCooldown(s, 'zone:d1', now + ZONE_RULES.retryMs)).toBe(0);

    abandonZone(s, story, now);
    expect(story.run).toBe(false);
    expect(story.wave).toBe(0);
    expect(onCooldown(s, 'zone:s1', now)).toBe(ZONE_RULES.retryMs);

    abandonZone(s, tut, now);
    expect(tut.run).toBe(false);
    expect(tut.wave).toBe(0);
    expect(onCooldown(s, 'zone:t1', now)).toBe(60_000);
    expect(onCooldown(s, 'zone:t1', now + 60_000)).toBe(0);
  });

  it('does not replace daily zones at local midnight while a daily zone is running', () => {
    const s = newGame('Alex', 'warrior');
    const day1 = new Date(2026, 5, 15, 23, 55, 0).getTime();
    const day2 = new Date(2026, 5, 16, 0, 5, 0).getTime();
    const running = makeZone({ id: 'd-run', found: true, run: true, wave: 1 });
    s.zones = { day: localDay(day1), cells: ['0:0'], list: [running] };

    const res = updateZones(s, { lat: 45, lon: 9 }, [], false, day2);
    expect(s.zones.day).toBe(localDay(day1));
    expect(s.zones.list).toContain(running);
    expect(res.changed).toBe(false);

    // Once the run ends, midnight replaces daily zones
    running.run = false;
    const res2 = updateZones(s, { lat: 45, lon: 9 }, [], false, day2);
    expect(s.zones.day).toBe(localDay(day2));
    expect(s.zones.list).toHaveLength(0);
    expect(res2.changed).toBe(true);
  });

  it('closeInterruptedZones closes mid-run zones (run true or wave > 0) and raises 0-Dignity party member to 1 if someone stands', () => {
    const s = newGame('Alex', 'warrior');
    const now = Date.now();
    const comp = createCharacter('Sam', 'rogue');
    s.companions.push(comp);
    s.player.cur.dignity = 10;
    comp.cur.dignity = 0;

    const daily = makeZone({ id: 'd-run', found: true, run: true, wave: 0 });
    const story = makeZone({ id: 's-mid', found: true, story: true, wave: 1, cleared: false });
    const tut = makeZone({ id: 't-run', found: true, tutorial: true, run: true, wave: 0 });
    const cleared = makeZone({ id: 'd-done', found: true, wave: 3, cleared: true });
    s.zones.list.push(daily, cleared);
    s.campaign.zone = story;
    s.tutorial.zone = tut;

    const closed = closeInterruptedZones(s, now);
    expect(closed).toBe(true);
    expect(daily.run).toBe(false);
    expect(daily.wave).toBe(0);
    expect(onCooldown(s, 'zone:d-run', now)).toBe(ZONE_RULES.retryMs);
    expect(story.run).toBe(false);
    expect(story.wave).toBe(0);
    expect(onCooldown(s, 'zone:s-mid', now)).toBe(ZONE_RULES.retryMs);
    expect(tut.run).toBe(false);
    expect(tut.wave).toBe(0);
    expect(onCooldown(s, 'zone:t-run', now)).toBe(60_000);
    // Cleared zone stays untouched
    expect(cleared.wave).toBe(3);
    expect(cleared.cleared).toBe(true);
    // Companion at 0 dignity raised to 1 because player is standing
    expect(comp.cur.dignity).toBe(1);
    expect(s.player.cur.dignity).toBe(10);
  });

  it('closeInterruptedZones does not raise dignity if nobody in the party is standing', () => {
    const s = newGame('Alex', 'warrior');
    const now = Date.now();
    s.player.cur.dignity = 0;
    s.zones.list.push(makeZone({ id: 'd1', found: true, run: true, wave: 0 }));

    expect(closeInterruptedZones(s, now)).toBe(true);
    expect(s.player.cur.dignity).toBe(0);
  });

  it('last wave win transitions daily, story, and tutorial zones from running to cleared (DES-41)', () => {
    const s = newGame('Alex', 'warrior');
    s.campaign.started = true;
    s.campaign.step = 5; // Act 1 final zone step
    s.campaign.place = { name: 'Old Square', lat: 45, lon: 9 };

    // 1. Daily zone: running -> cleared
    const daily = makeZone({ id: 'd-clear', found: true, run: false, wave: 0 });
    s.zones.list.push(daily);
    startZoneRun(daily);
    const bDaily = startBattle(s, [{ id: 'pigeon', level: 1 }], { hostile: true, zone: { id: daily.id, wave: 2, waves: 3 } });
    Object.assign(bDaily, { outcome: 'win', rewards: { xp: 10, coins: 5, items: [], messages: [], defeated: ['pigeon'] } });
    settle(s, bDaily);
    expect(daily.cleared).toBe(true);
    expect(daily.run).toBe(false);

    // 2. Story zone: running -> cleared (and completes campaign step)
    const story = makeZone({ id: 's-clear', found: true, story: true, run: false, wave: 0 });
    s.campaign.zone = story;
    startZoneRun(story);
    const bStory = startBattle(s, [{ id: 'pigeon', level: 1 }], { hostile: true, zone: { id: story.id, wave: 1, waves: 2 } });
    Object.assign(bStory, { outcome: 'win', rewards: { xp: 10, coins: 5, items: [], messages: [], defeated: ['pigeon'] } });
    settle(s, bStory);
    expect(story.cleared).toBe(true);
    expect(story.run).toBe(false);

    // 3. Tutorial zone: running -> cleared
    const tut = makeZone({ id: 't-clear', found: true, tutorial: true, run: false, wave: 0 });
    s.tutorial.zone = tut;
    s.tutorial.step = 4;
    startZoneRun(tut);
    const bTut = startBattle(s, [{ id: 'pigeon', level: 1 }], { hostile: true, zone: { id: tut.id, wave: 1, waves: 2 } });
    Object.assign(bTut, { outcome: 'win', rewards: { xp: 10, coins: 5, items: [], messages: [], defeated: ['pigeon'] } });
    settle(s, bTut);
    expect(tut.cleared).toBe(true);
    expect(tut.run).toBe(false);
  });

  it('walk-away marks daily zone lost (terminal), while story and tutorial only enter cooldown (DES-41)', () => {
    const s = newGame('Alex', 'warrior');
    const now = Date.now();
    const daily = makeZone({ id: 'd-walk', found: true });
    const story = makeZone({ id: 's-walk', found: true, story: true });
    const tut = makeZone({ id: 't-walk', found: true, tutorial: true });
    s.zones.list.push(daily);
    s.campaign.zone = story;
    s.tutorial.zone = tut;

    for (const z of [daily, story, tut]) {
      startZoneRun(z);
      const b = startBattle(s, [{ id: 'pigeon', level: 1 }], { hostile: true, zone: { id: z.id, wave: 0, waves: 2 } });
      walkAway(b);
      settle(s, b);
    }

    expect(daily.lost).toBe(true);
    expect(daily.run).toBe(false);
    expect(onCooldown(s, 'zone:d-walk', now)).toBe(ZONE_RULES.retryMs);

    expect(story.lost).toBeUndefined();
    expect(story.run).toBe(false);
    expect(onCooldown(s, 'zone:s-walk', now)).toBe(ZONE_RULES.retryMs);

    expect(tut.lost).toBeUndefined();
    expect(tut.run).toBe(false);
    expect(onCooldown(s, 'zone:t-walk', now)).toBe(60_000);
  });

  it('defeat closes daily, story, and tutorial runs into cooldown without setting lost (DES-41)', () => {
    const s = newGame('Alex', 'warrior');
    const now = Date.now();
    const daily = makeZone({ id: 'd-lose', found: true });
    const story = makeZone({ id: 's-lose', found: true, story: true });
    const tut = makeZone({ id: 't-lose', found: true, tutorial: true });
    s.zones.list.push(daily);
    s.campaign.zone = story;
    s.tutorial.zone = tut;

    for (const z of [daily, story, tut]) {
      startZoneRun(z);
      const b = startBattle(s, [{ id: 'pigeon', level: 1 }], { hostile: true, zone: { id: z.id, wave: 0, waves: 2 } });
      Object.assign(b, { outcome: 'lose' });
      settle(s, b);
      expect(z.lost).toBeUndefined();
      expect(z.run).toBe(false);
      expect(z.wave).toBe(0);
    }

    expect(onCooldown(s, 'zone:d-lose', now)).toBe(ZONE_RULES.retryMs);
    expect(onCooldown(s, 'zone:s-lose', now)).toBe(ZONE_RULES.retryMs);
    expect(onCooldown(s, 'zone:t-lose', now)).toBe(60_000);
  });
});
