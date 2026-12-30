import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensurePlace } from '../../src/campaign';
import * as overpass from '../../src/overpass';
import {
  cachedPois,
  cachedStoryPois,
  cacheFar,
  clearPoiCache,
  clearStoryPoiCache,
  ensureRoads,
  fetchFarShops,
  fetchPois,
  fetchStoryPois,
  stalePois,
  staleStoryPois,
} from '../../src/places';
import { buildQuery, buildShopQuery, buildStoryQuery, dedupeNearby, MIN_GAP_BY_TYPE } from '../../src/pois';
import { newGame } from '../../src/state';
import * as storage from '../../src/storage';
import { offset } from '../../src/util';

const CENTER = { lat: 45.0, lon: 9.0 };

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

function node(id: number, tags: Record<string, string>, lat: number, lon: number) {
  return { type: 'node', id, lat, lon, tags };
}

describe('DES-26 places and story searches', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', makeMemoryStorage());
    clearPoiCache();
    clearStoryPoiCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('uses 150 m spacing for alchemist, emporium and armorer', () => {
    expect(MIN_GAP_BY_TYPE.alchemist).toBe(150);
    expect(MIN_GAP_BY_TYPE.emporium).toBe(150);
    expect(MIN_GAP_BY_TYPE.armorer).toBe(150);
    const a = { id: 'node/1', name: 'Shop A', type: 'emporium' as const, lat: CENTER.lat, lon: CENTER.lon };
    const close = { id: 'node/2', name: 'Shop B', type: 'emporium' as const, ...offset(CENTER, 120, 0) };
    const far = { id: 'node/3', name: 'Shop C', type: 'emporium' as const, ...offset(CENTER, 160, 0) };
    const kept = dedupeNearby([a, close, far], CENTER);
    expect(kept.map((p) => p.id)).toEqual(['node/1', 'node/3']);
  });

  it('builds queries with the centres, radii and filters declared by DES-26', () => {
    const qNear = buildQuery(CENTER.lat, CENTER.lon);
    expect(qNear).toContain('around:500,45.000000,9.000000');
    const qShop = buildShopQuery(CENTER.lat, CENTER.lon, ['emporium', 'armorer']);
    expect(qShop).toContain('around:1000,45.000000,9.000000');
    expect(qShop).toContain('supermarket');
    expect(qShop).toContain('hardware');
    expect(qShop).not.toContain('pharmacy');
    const qStory = buildStoryQuery(CENTER.lat, CENTER.lon);
    expect(qStory).toContain('around:1000,45.000000,9.000000');
    expect(qStory).not.toContain('parking');
    expect(qStory).not.toContain('industrial');
    expect(qStory).not.toContain('park');
  });

  it('fetches distant shops for missing types only and retries when far is false', async () => {
    const farEmp = offset(CENTER, 800, 0);
    const askSpy = vi.spyOn(overpass, 'ask')
      // Vicini: has tavern, alchemist, armorer -> only emporium missing
      .mockResolvedValueOnce({
        elements: [
          node(1, { amenity: 'cafe', name: 'Bar' }, CENTER.lat, CENTER.lon),
          node(2, { amenity: 'pharmacy', name: 'Farmacia' }, CENTER.lat, CENTER.lon),
          node(3, { shop: 'hardware', name: 'Ferramenta' }, CENTER.lat, CENTER.lon),
        ],
      })
      // Negozi lontani fails first
      .mockRejectedValueOnce(new Error('offline'));

    const first = await fetchPois(CENTER, 1_000_000);
    expect(askSpy).toHaveBeenCalledTimes(2);
    expect(first.some((p) => p.type === 'emporium')).toBe(false);
    expect(cacheFar()).toBe(false);

    // Retry succeeds with an emporium at 800 m
    askSpy.mockResolvedValueOnce({
      elements: [node(4, { shop: 'supermarket', name: 'Far Market' }, farEmp.lat, farEmp.lon)],
    });
    const updated = await fetchFarShops(CENTER, 1_001_000);
    expect(updated?.some((p) => p.name === 'Far Market')).toBe(true);
    expect(cacheFar()).toBe(true);
  });

  it('keeps stale cache up to 14 days within 1 km and rejects future timestamps', () => {
    const now = 1_780_000_000_000;
    const samplePoi = { id: 'node/1', name: 'Cafe', type: 'tavern', lat: CENTER.lat, lon: CENTER.lon };

    // Valid stale: 13 days old, 900 m away
    storage.set('urbanrpg.poiCache.v5', JSON.stringify({ center: CENTER, time: now - 13 * 86_400_000, pois: [samplePoi] }));
    expect(cachedPois(CENTER, now)).toBeNull();
    expect(stalePois(offset(CENTER, 900, 0), now)).toHaveLength(1);
    expect(stalePois(offset(CENTER, 1100, 0), now)).toBeNull();

    // Fresh cache TTL is 24 h (kills 10-day mutant) and refetch distance is 250 m (kills 600 m mutant)
    storage.set('urbanrpg.poiCache.v5', JSON.stringify({ center: CENTER, time: now - 23 * 3_600_000, pois: [samplePoi] }));
    expect(cachedPois(offset(CENTER, 240, 0), now)).toHaveLength(1);
    expect(cachedPois(offset(CENTER, 260, 0), now)).toBeNull();
    storage.set('urbanrpg.poiCache.v5', JSON.stringify({ center: CENTER, time: now - 25 * 3_600_000, pois: [samplePoi] }));
    expect(cachedPois(CENTER, now)).toBeNull();

    // Too old: 15 days
    storage.set('urbanrpg.poiCache.v5', JSON.stringify({ center: CENTER, time: now - 15 * 86_400_000, pois: [samplePoi] }));
    expect(stalePois(CENTER, now)).toBeNull();

    // Future timestamp is expired
    storage.set('urbanrpg.poiCache.v5', JSON.stringify({ center: CENTER, time: now + 60_000, pois: [samplePoi] }));
    expect(cachedPois(CENTER, now)).toBeNull();
    expect(stalePois(CENTER, now)).toBeNull();

    // Story cache: 50 m centre tolerance, future rejected, stale only for same Base
    storage.set('urbanrpg.poiStory.v1', JSON.stringify({ center: CENTER, time: now - 60_000, pois: [samplePoi] }));
    expect(cachedStoryPois(offset(CENTER, 40, 0), now)).toHaveLength(1);
    expect(cachedStoryPois(offset(CENTER, 60, 0), now)).toBeNull();
    storage.set('urbanrpg.poiStory.v1', JSON.stringify({ center: CENTER, time: now - 5 * 86_400_000, pois: [samplePoi] }));
    expect(staleStoryPois(offset(CENTER, 40, 0), now)).toHaveLength(1);
    expect(staleStoryPois(offset(CENTER, 60, 0), now)).toBeNull();
    storage.set('urbanrpg.poiStory.v1', JSON.stringify({ center: CENTER, time: now + 60_000, pois: [samplePoi] }));
    expect(cachedStoryPois(CENTER, now)).toBeNull();
    expect(staleStoryPois(CENTER, now)).toBeNull();

    // Roads cache: future timestamp triggers refetch, 7-day TTL (kills 70-day mutant), 300 m radius (kills 600 m mutant)
    storage.set('urbanrpg.roads.v1', JSON.stringify({ center: CENTER, time: now + 60_000, lines: [[45, 9, 45.001, 9.001]] }));
    const roadSpy = vi.spyOn(overpass, 'ask').mockResolvedValue({ elements: [] });
    ensureRoads(CENTER, true, now);
    expect(roadSpy).toHaveBeenCalledWith(expect.stringContaining('around:600'), 'roads');
  });

  it('roads cache respects 7-day TTL and 300 m refetch distance (R5/R-4)', async () => {
    const now = 1_780_000_000_000;
    const roadSpy = vi.spyOn(overpass, 'ask').mockResolvedValue({ elements: [] });
    // Far away to clear any in-memory RoadIndex from previous tests
    const base1 = { lat: 46.0, lon: 10.0 };
    // 8 days old (> 7 days) at same spot -> must refetch
    storage.set('urbanrpg.roads.v1', JSON.stringify({ center: base1, time: now - 8 * 86_400_000, lines: [[46, 10, 46.001, 10.001]] }));
    ensureRoads(base1, true, now);
    expect(roadSpy).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 5; i++) await Promise.resolve();

    // Fresh cache at base2, queried at 310 m (> 300 m) -> must refetch
    const base2 = { lat: 47.0, lon: 11.0 };
    roadSpy.mockClear();
    storage.set('urbanrpg.roads.v1', JSON.stringify({ center: base2, time: now - 86_400_000, lines: [[47, 11, 47.001, 11.001]] }));
    ensureRoads(offset(base2, 310, 0), true, now);
    expect(roadSpy).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });

  it('far shops pick only the nearest missing shop, respect 150 m spacing, save cache, and preserve original time (R5/R-4, R5/R-9)', async () => {
    const t0 = 1_780_000_000_000;
    const tRetry = t0 + 23 * 3_600_000; // 23 h later
    const tAfter = t0 + 25 * 3_600_000; // 25 h after original fetch (> 24 h)
    const askSpy = vi.spyOn(overpass, 'ask')
      // Vicini: has tavern, alchemist (at CENTER), armorer -> ONLY emporium missing
      .mockResolvedValueOnce({
        elements: [
          node(1, { amenity: 'cafe', name: 'Bar' }, CENTER.lat, CENTER.lon),
          node(2, { amenity: 'pharmacy', name: 'Near Pharma' }, CENTER.lat, CENTER.lon),
          node(3, { shop: 'hardware', name: 'Near Hardware' }, CENTER.lat, CENTER.lon),
        ],
      })
      // First far-shops attempt fails
      .mockRejectedValueOnce(new Error('offline'));

    await fetchPois(CENTER, t0);
    // Verify second query asked ONLY for missing type (supermarket), not pharmacy/hardware
    const qFar = askSpy.mock.calls[1][0];
    expect(qFar).toContain('supermarket');
    expect(qFar).not.toContain('pharmacy');
    expect(qFar).not.toContain('hardware');

    // Retry returns two emporiums (700 m and 900 m) -> only nearest added
    const emp700 = offset(CENTER, 700, 0);
    const emp900 = offset(CENTER, 900, 0);
    askSpy.mockResolvedValueOnce({
      elements: [
        node(10, { shop: 'supermarket', name: 'Closer Emporium' }, emp700.lat, emp700.lon),
        node(11, { shop: 'supermarket', name: 'Farther Emporium' }, emp900.lat, emp900.lon),
      ],
    });
    const updated = await fetchFarShops(CENTER, tRetry);
    expect(updated?.filter((p) => p.type === 'emporium').map((p) => p.name)).toEqual(['Closer Emporium']);
    expect(cacheFar()).toBe(true);

    // Persisted in poiCache.v5 with original t0 timestamp (R5/R-9)
    const saved = JSON.parse(storage.get('urbanrpg.poiCache.v5')!);
    expect(saved.time).toBe(t0);
    expect(saved.far).toBe(true);
    expect(saved.pois.some((p: { name: string }) => p.name === 'Closer Emporium')).toBe(true);
    expect(cachedPois(CENTER, tAfter)).toBeNull();

    // Story search is saved to poiStory.v1
    const storyPlace = offset(CENTER, 400, 0);
    askSpy.mockResolvedValueOnce({
      elements: [node(20, { amenity: 'bank', name: 'Story Bank' }, storyPlace.lat, storyPlace.lon)],
    });
    const storyRes = await fetchStoryPois(CENTER, t0);
    expect(storyRes.map((p) => p.name)).toEqual(['Story Bank']);
    expect(cachedStoryPois(CENTER, t0 + 1000)?.map((p) => p.name)).toEqual(['Story Bank']);
  });

  it('INV-13: failed story search leaves no place; successful empty story search allows generic spot', async () => {
    const s = newGame('StoryHero', 'bard');
    s.base = { lat: CENTER.lat, lon: CENTER.lon, setAt: 0, movedAt: 0, storage: [] };
    s.campaign.started = true;
    s.campaign.step = 0;
    s.campaign.place = null;

    // Failed search (poisReady = false, empty pois) -> no place assigned
    expect(ensurePlace(s, CENTER, [], false)).toBe(false);
    expect(s.campaign.place).toBeNull();

    // Successful empty search (fetchStoryPois returned []) -> generic spot allowed
    vi.spyOn(overpass, 'ask').mockResolvedValueOnce({ elements: [] });
    const storyPois = await fetchStoryPois(CENTER, 1_000_000);
    expect(storyPois).toEqual([]);
    expect(ensurePlace(s, CENTER, storyPois, true)).toBe(true);
    const place = s.campaign.place as { poiId?: string } | null;
    expect(place).not.toBeNull();
    expect(place?.poiId).toBeUndefined();
  });
});
