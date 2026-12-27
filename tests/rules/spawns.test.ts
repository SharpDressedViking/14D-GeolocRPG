import { describe, expect, it } from 'vitest';
import { SPAWN, updateSpawns } from '../../src/spawns';
import { newGame } from '../../src/state';

describe('DES-19 spawns target', () => {
  it('SPAWN.target is 5', () => {
    expect(SPAWN.target).toBe(5);
  });

  it('with more than 5 valid groups, none is removed and none is added', () => {
    const s = newGame('Walker', 'warrior');
    s.tutorial.done = true;
    const at = { lat: 45.0, lon: 9.0 };
    const now = Date.now();
    s.spawns = Array.from({ length: 7 }, (_, i) => ({
      id: `sp-${i}`,
      lat: at.lat + 0.0001 * (i + 1),
      lon: at.lon,
      enemies: [{ id: 'pigeon', level: 1 }],
      expires: now + 600_000,
    }));
    const changed = updateSpawns(s, at, now);
    expect(changed).toBe(false);
    expect(s.spawns).toHaveLength(7);
    expect(s.spawns.map((x) => x.id)).toEqual(['sp-0', 'sp-1', 'sp-2', 'sp-3', 'sp-4', 'sp-5', 'sp-6']);
  });
});
