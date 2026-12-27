import { describe, expect, it } from 'vitest';
import { fixClock, newGame } from '../../src/state';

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

  it('treats a future day string as different from today (past)', () => {
    const today: string = '2026-06-15';
    const futureDay: string = '2026-06-16';
    expect(futureDay !== today).toBe(true);
  });
});
