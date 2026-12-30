import { describe, expect, it } from 'vitest';
import { atBase, BASE, BASE_REST, canPlaceBase, deposit, lastWeeklyReset, moveCost, nextWeeklyReset, placeBase, withdraw } from '../../src/base';
import { GEAR_BAG_MAX } from '../../src/data/gear';
import { restCost, restTiers } from '../../src/rest';
import { exportText, readSave } from '../../src/saves';

function deserialize(text: string) {
  const res = readSave(text);
  if (res.outcome !== 'ok') throw new Error(`readSave failed: ${res.outcome}`);
  return res.state;
}
const serialize = (s: Parameters<typeof exportText>[0]) => exportText(s, null);
import { newGame } from '../../src/state';
import type { Gear } from '../../src/types';
import { offset } from '../../src/util';

const HERE = { lat: 45.4642, lon: 9.19 };
const piece = (i: number): Gear => ({ uid: `g${i}`, base: 'umbrella', rarity: 'standard', ilvl: 1, affixes: [] });
const at = (y: number, m: number, d: number, hh: number, mm: number) => new Date(y, m - 1, d, hh, mm).getTime();

describe('base', () => {
  it('weekly reset is Sunday 23:59 local time', () => {
    // 2026-12-20 is a Sunday.
    expect(lastWeeklyReset(at(2026, 12, 18, 10, 0))).toBe(at(2026, 12, 13, 23, 59));
    expect(lastWeeklyReset(at(2026, 12, 20, 23, 58))).toBe(at(2026, 12, 13, 23, 59));
    expect(lastWeeklyReset(at(2026, 12, 20, 23, 59))).toBe(at(2026, 12, 20, 23, 59));
    expect(lastWeeklyReset(at(2026, 12, 21, 0, 30))).toBe(at(2026, 12, 20, 23, 59));
    expect(nextWeeklyReset(at(2026, 12, 18, 10, 0))).toBe(at(2026, 12, 20, 23, 59));
  });

  it('first setup is free and does not use the weekly move; moving costs coins once a week', () => {
    const s = newGame('T', 'bard');
    s.coins = 100;
    const fri = at(2026, 12, 18, 10, 0);
    expect(placeBase(s, HERE, fri)).toEqual({ ok: true, cost: 0 });
    expect(s.coins).toBe(100);
    const there = offset(HERE, 500, 0);
    expect(placeBase(s, there, fri + 1000)).toEqual({ ok: true, cost: moveCost(s) });
    expect(s.coins).toBe(100 - moveCost(s));
    expect(s.base!.lat).toBeCloseTo(there.lat);
    s.coins = 1000;
    expect(canPlaceBase(s, at(2026, 12, 20, 23, 58)).ok).toBe(false);
    expect(canPlaceBase(s, at(2026, 12, 20, 23, 59)).ok).toBe(true);
    s.coins = 0;
    expect(canPlaceBase(s, at(2026, 12, 21, 9, 0)).ok).toBe(false);
  });

  it('rest is much cheaper than a tavern', () => {
    const s = newGame('T', 'bard');
    s.player.level = 10;
    const base = restTiers(BASE_REST);
    const pub = restTiers('Pub');
    expect(base.map((t) => t.id)).toEqual(['quick', 'mid', 'full']);
    for (let i = 0; i < 3; i++) expect(restCost(s, base[i])).toBeLessThanOrEqual(restCost(s, pub[i]) * 0.3);
  });

  it('storage holds 100 pieces and survives save/load', () => {
    const s = newGame('T', 'bard');
    expect(deposit(s, piece(0))).toBe(false); // no base yet
    placeBase(s, HERE);
    expect(atBase(s, offset(HERE, 20, 0))).toBe(true);
    expect(atBase(s, offset(HERE, 30, 0))).toBe(false);
    for (let i = 0; i < BASE.storageMax + 1; i++) {
      const g = piece(i);
      s.gear = [g];
      if (i < BASE.storageMax) {
        expect(deposit(s, g)).toBe(true);
      } else {
        const before = structuredClone(s);
        expect(deposit(s, g)).toBe(false);
        expect(s).toEqual(before);
        expect(s.gear).toContainEqual(g);
      }
    }
    expect(s.base!.storage.length).toBe(BASE.storageMax);
    const s2 = deserialize(serialize(s));
    expect(s2.base!.storage.length).toBe(BASE.storageMax);
    s2.gear = [];
    expect(withdraw(s2, s2.base!.storage[0], GEAR_BAG_MAX)).toBe(true);
    expect(s2.gear.length).toBe(1);
    s2.gear = Array.from({ length: GEAR_BAG_MAX }, (_, i) => piece(1000 + i));
    expect(withdraw(s2, s2.base!.storage[0], GEAR_BAG_MAX)).toBe(false);
  });

  it('old saves get no base', () => {
    const s = newGame('T', 'bard') as any;
    delete s.base;
    s.version = 7;
    expect(deserialize(JSON.stringify(s)).base).toBeNull();
  });
});
