import { describe, expect, it } from 'vitest';
import { canReportPlace, stepsDoneToday } from '../../src/campaign';
import { canReportGuide } from '../../src/guide';
import { canReportDelivery } from '../../src/quests';
import { fixClock, newGame } from '../../src/state';
import { addDailyDistance, nextDailyGoal } from '../../src/walk';
import { updateZones } from '../../src/zones';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('fixClock (DES-49, INV-20)', () => {
  for (const [label, shift] of [
    ['1 hour back', HOUR],
    ['1 day back', DAY],
  ] as const) {
    it(`clamps every DES-49 field when clock moves ${label}`, () => {
      const now = Date.now();
      const future = now + shift;
      const nextMidnightDate = new Date(now);
      nextMidnightDate.setHours(24, 0, 0, 0);
      const nextMidnight = nextMidnightDate.getTime();

      const s = newGame('Aldo', 'warrior');
      s.lastRegenAt = future;
      s.lastSpawnAt = future;
      s.walk.lastFixAt = future;
      s.walk.anchor = { lat: 45, lon: 9, t: future };
      s.base = { lat: 45, lon: 9, setAt: now - DAY, movedAt: future, storage: [] };
      s.humiliatedUntil = future + 20 * MIN;
      s.cooldowns = {
        'travel:1': future + 2 * HOUR,
        'zone:1': future + HOUR,
        'tavern:1': future + 2 * DAY,
      };
      s.tavernOffers = {
        'node/1': { expires: future + 5 * HOUR, companions: [], quests: [] },
      };
      s.spawns = [
        { id: 'sp-reg', lat: 45, lon: 9, enemies: [{ id: 'pigeon', level: 1 }], expires: future + HOUR },
        { id: 'sp-tut', lat: 45, lon: 9, enemies: [{ id: 'pigeon', level: 1 }], expires: future + HOUR, tutorial: true },
      ];

      fixClock(s, now);

      expect(s.lastRegenAt).toBe(now);
      expect(s.lastSpawnAt).toBe(now);
      expect(s.walk.lastFixAt).toBe(now);
      expect(s.base.movedAt).toBe(now);
      expect(s.walk.anchor).toBeNull();
      expect(s.humiliatedUntil).toBe(now + 15 * MIN);
      expect(s.cooldowns['travel:1']).toBe(now + HOUR);
      expect(s.cooldowns['zone:1']).toBe(now + 30 * MIN);
      expect(s.cooldowns['tavern:1']).toBe(nextMidnight);
      expect(s.tavernOffers['node/1'].expires).toBe(now + 2 * HOUR);
      expect(s.spawns[0].expires).toBe(now + 20 * MIN);
      expect(s.spawns[1].expires).toBe(future + HOUR); // tutorial spawn untouched
    });
  }

  it('leaves valid (non-future) timestamps untouched (R2/R-7)', () => {
    const now = Date.now();
    const s = newGame('Aldo', 'warrior');
    s.lastRegenAt = now - 5 * MIN;
    s.lastSpawnAt = now - 10 * MIN;
    s.walk.lastFixAt = now - MIN;
    s.walk.anchor = { lat: 45, lon: 9, t: now - 30_000 };
    s.base = { lat: 45, lon: 9, setAt: now - DAY, movedAt: now - HOUR, storage: [] };
    s.humiliatedUntil = now + 5 * MIN;
    s.cooldowns = {
      'travel:1': now + 10 * MIN,
      'zone:1': now + 10 * MIN,
      'tavern:1': now + HOUR,
    };
    s.tavernOffers = {
      'node/1': { expires: now + HOUR, companions: [], quests: [] },
    };
    s.spawns = [
      { id: 'sp-reg', lat: 45, lon: 9, enemies: [{ id: 'pigeon', level: 1 }], expires: now + 10 * MIN },
    ];

    fixClock(s, now);

    expect(s.lastRegenAt).toBe(now - 5 * MIN);
    expect(s.lastSpawnAt).toBe(now - 10 * MIN);
    expect(s.walk.lastFixAt).toBe(now - MIN);
    expect(s.walk.anchor).toEqual({ lat: 45, lon: 9, t: now - 30_000 });
    expect(s.base.movedAt).toBe(now - HOUR);
    expect(s.humiliatedUntil).toBe(now + 5 * MIN);
    expect(s.cooldowns['travel:1']).toBe(now + 10 * MIN);
    expect(s.cooldowns['zone:1']).toBe(now + 10 * MIN);
    expect(s.cooldowns['tavern:1']).toBe(now + HOUR);
    expect(s.tavernOffers['node/1'].expires).toBe(now + HOUR);
    expect(s.spawns[0].expires).toBe(now + 10 * MIN);
  });

  it('treats a future day string as different from today (past) across walk, zones, campaign, quests, and guide (R2/R-7)', () => {
    const now = Date.now();
    const futureDay = '2026-06-16';
    const today = '2026-06-15';

    // walk
    {
      const s = newGame('Aldo', 'warrior');
      s.walk.day = futureDay;
      s.walk.today = 500;
      s.walk.goalsClaimed = 1;
      expect(nextDailyGoal(s, now)?.today).toBe(0);
      addDailyDistance(s, 50, now, false);
      expect(s.walk.day).toBe(today);
      expect(s.walk.today).toBe(50);
      expect(s.walk.goalsClaimed).toBe(0);
    }

    // zones
    {
      const s = newGame('Aldo', 'warrior');
      s.zones = {
        day: futureDay,
        cells: ['0:0'],
        list: [{ id: 'z1', name: 'Old', theme: 'park', lat: 45, lon: 9, found: true, wave: 0, cleared: false }],
      };
      const res = updateZones(s, { lat: 45, lon: 9 }, [], false, now);
      expect(res.changed).toBe(true);
      expect(s.zones.day).toBe(today);
      expect(s.zones.list).toEqual([]);
      expect(s.zones.cells).toEqual([]);
    }

    // campaign
    {
      const s = newGame('Aldo', 'warrior');
      s.campaign.started = true;
      s.campaign.act = 0;
      s.campaign.step = 0;
      s.campaign.place = { lat: 45, lon: 9, name: 'Cafe', poiId: 'node/1' };
      s.campaign.lastDoneDay = futureDay;
      s.campaign.doneToday = 2;
      s.campaign.rerollDay = futureDay;
      expect(stepsDoneToday(s, now)).toBe(0);
      expect(canReportPlace(s, now)).toBe(true);
    }

    // quests
    {
      const q = {
        id: 'q1',
        kind: 'delivery' as const,
        title: 'Deliver',
        text: 'Deliver',
        rewardCoins: 10,
        rewardXp: 10,
        done: false,
        pickupPoi: { id: 'p1', name: 'A', type: 'tavern' as const, lat: 45, lon: 9 },
        dropPoi: { id: 'p2', name: 'B', type: 'guild' as const, lat: 45.01, lon: 9 },
        rerollDay: futureDay,
      };
      expect(canReportDelivery(q, today)).toBe(true);
    }

    // guide
    {
      const s = newGame('Aldo', 'warrior');
      s.tutorial.done = false;
      s.tutorial.step = 0; // 'fight' -> objective kind 'enemy'
      s.tutorial.spawnId = 'sp1';
      s.tutorial.reported = { enemy: futureDay };
      expect(canReportGuide(s, now)).toBe(true);
      s.tutorial.reported = { enemy: today };
      expect(canReportGuide(s, now)).toBe(false);
    }
  });
});
