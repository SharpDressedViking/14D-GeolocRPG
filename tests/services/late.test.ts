import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ask, OverpassError, resetRetry, retryIn, stopAll } from '../../src/overpass';
import { ensureRoads, fetchPois, resetRoadsRetry } from '../../src/places';
import { acceptQuest, hireCompanion } from '../../src/quests';
import { rest, restCost, restTiers } from '../../src/rest';
import { getRoadIndex, setRoads } from '../../src/roads';
import { buyConsumable, buyGearItem, newGame, onCooldown } from '../../src/state';
import type { Gear, Quest } from '../../src/types';
import { stopCheck, update } from '../../src/update';

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear() { map.clear(); },
    getItem(k: string) { return map.has(k) ? map.get(k)! : null; },
    key(i: number) { return [...map.keys()][i] ?? null; },
    removeItem(k: string) { map.delete(k); },
    setItem(k: string, v: string) { map.set(k, String(v)); },
  };
}

function makeGear(uid: string): Gear {
  return {
    uid,
    base: 'umbrella',
    rarity: 'unique',
    ilvl: 1,
    affixes: [],
  };
}

describe('late responses and concurrency guards (DES-48, INV-19)', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', makeMemoryStorage());
    vi.stubGlobal('navigator', { onLine: true });
    resetRetry('places');
    resetRetry('roads');
    resetRoadsRetry();
  });

  afterEach(() => {
    stopAll();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('stopAll rejects an in-flight Overpass request with reason stopped without adding backoff', async () => {
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    })));
    const p = ask('[out:json];node(1);out;', 'places');
    stopAll();
    await expect(p).rejects.toSatisfy((e: unknown) => e instanceof OverpassError && e.reason === 'stopped');
    expect(retryIn('places')).toBe(0);
    expect(retryIn('roads')).toBe(0);
  });

  it('roads response for a centre > 300 m away enters cache but does not replace live road index', async () => {
    const startPos = { lat: 45.0, lon: 9.0 };
    const farPos = { lat: 45.01, lon: 9.0 }; // ~1.1 km north
    let resolveFetch!: (res: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => { resolveFetch = r; })));

    setRoads(startPos, [[45.0, 9.0, 45.001, 9.001]]);
    const before = getRoadIndex();
    ensureRoads(farPos, true, Date.now());
    // Player moves back far away from `farPos` (> 300 m) before the response arrives
    ensureRoads(startPos, true, Date.now());

    resolveFetch(new Response(JSON.stringify({
      elements: [{ type: 'way', geometry: [{ lat: 45.01, lon: 9.0 }, { lat: 45.011, lon: 9.001 }] }],
    }), { status: 200 }));
    for (let i = 0; i < 20; i++) await Promise.resolve();

    expect(getRoadIndex()).toBe(before);
    const cached = localStorage.getItem('urbanrpg.roads.v1');
    expect(cached).not.toBeNull();
  });

  it('stopping an in-flight roads request does not impose the 5-minute retry delay', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => {
      calls++;
      if (calls === 1) {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        });
      }
      return Promise.resolve(new Response(JSON.stringify({ elements: [] }), { status: 200 }));
    }));

    const pos = { lat: 45.2, lon: 9.2 };
    ensureRoads(pos, true, Date.now());
    expect(calls).toBe(1);
    stopAll();
    for (let i = 0; i < 20; i++) await Promise.resolve();

    // Retry immediately at the exact same timestamp (no 5-minute wait).
    ensureRoads(pos, true, Date.now());
    expect(calls).toBe(2);
  });

  it('fetchPois writes its result to cache even when the player moved far away', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({
      elements: [{ type: 'node', id: 42, lat: 45.0, lon: 9.0, tags: { amenity: 'cafe', name: 'Cache Cafe' } }],
    }), { status: 200 }))));

    const pois = await fetchPois({ lat: 45.0, lon: 9.0 });
    expect(pois.some((p) => p.name === 'Cache Cafe')).toBe(true);
    const raw = localStorage.getItem('urbanrpg.poiCache.v5');
    expect(raw).not.toBeNull();
    expect(raw).toContain('Cache Cafe');
  });

  it('stopCheck restores previous status when an update check is interrupted', () => {
    update.status = 'checking';
    stopCheck();
    expect(update.status).toBe('idle');
  });

  it('double-tap rules reject a second purchase, unique gear buy, quest accept, hire, and rest', () => {
    const s = newGame('Elena', 'warrior');

    // buyConsumable
    s.coins = 80;
    s.inventory = {};
    expect(buyConsumable(s, 'coffee', 60)).toBe(true);
    expect(buyConsumable(s, 'coffee', 60)).toBe(false);
    expect(s.coins).toBe(20);
    expect(s.inventory.coffee).toBe(1);

    // buyGearItem (unique / sold-out cooldown checked in the rule)
    s.coins = 500;
    s.gear = [];
    const key = 'bought:poi-1:2026-06-15:stapler';
    expect(buyGearItem(s, makeGear('g1'), 100, 20, key, 60_000)).toBe(true);
    expect(onCooldown(s, key)).toBeGreaterThan(0);
    expect(buyGearItem(s, makeGear('g2'), 100, 20, key, 60_000)).toBe(false);
    expect(s.coins).toBe(400);
    expect(s.gear.length).toBe(1);

    // acceptQuest
    const q: Quest = {
      id: 'q1',
      kind: 'bounty',
      title: 'Test job',
      text: 'Do it',
      count: 1,
      progress: 0,
      done: false,
      rewardCoins: 10,
      rewardXp: 10,
    };
    s.tavernOffers['poi-1'] = { expires: Date.now() + 60_000, quests: [q], companions: [] };
    s.quests = [];
    expect(acceptQuest(s, 'poi-1', q)).toBe(true);
    expect(acceptQuest(s, 'poi-1', q)).toBe(false);
    expect(s.quests.length).toBe(1);

    // hireCompanion
    const comp = newGame('Marco', 'rogue').player;
    comp.id = 'c-1';
    s.coins = 500;
    s.companions = [];
    s.tavernOffers['poi-1'].companions = [comp];
    s.tavernOffers['poi-1'].freeId = comp.id;
    expect(hireCompanion(s, 'poi-1', comp.id)).not.toBeNull();
    expect(hireCompanion(s, 'poi-1', comp.id)).toBeNull();
    expect(s.companions.length).toBe(1);

    // rest (double tap + out-of-range check in rule, R8/R-3)
    const tier = restTiers('Pub')[0];
    const cost = restCost(s, tier);
    s.coins = cost;
    s.player.cur.dignity = 1;
    // 30 m north > 25 m tavern radius -> rejected without spending coins or restoring
    expect(rest(s, 'Pub', tier.id, undefined, { pos: { lat: 45.00027, lon: 9.0 }, at: { lat: 45.0, lon: 9.0 }, radius: 25 })).toBe(false);
    expect(s.coins).toBe(cost);
    expect(s.player.cur.dignity).toBe(1);
    // Within 24 m -> succeeds once; second call rejected for insufficient coins
    expect(rest(s, 'Pub', tier.id, undefined, { pos: { lat: 45.00021, lon: 9.0 }, at: { lat: 45.0, lon: 9.0 }, radius: 25 })).toBe(true);
    expect(rest(s, 'Pub', tier.id, undefined, { pos: { lat: 45.00021, lon: 9.0 }, at: { lat: 45.0, lon: 9.0 }, radius: 25 })).toBe(false);
    expect(s.coins).toBe(0);
  });
});
