import { ask, OverpassError } from './overpass';
import {
  buildQuery,
  buildShopQuery,
  buildStoryQuery,
  dedupeNearby,
  FAR_SHOP_RADIUS,
  FAR_SHOP_TYPES,
  parseOverpass,
  REFETCH_DISTANCE,
  STORY_RADIUS,
  STORY_REFETCH_DISTANCE,
} from './pois';
import { buildRoadQuery, getRoadIndex, parseRoads, ROADS, setRoads } from './roads';
import * as storage from './storage';
import type { Poi } from './types';
import { distance } from './util';

const POI_CACHE_KEY = 'urbanrpg.poiCache.v5'; // v5: places thinned by spacing over the whole area, no per-type count cap
const STORY_CACHE_KEY = 'urbanrpg.poiStory.v1'; // DES-26: separate cache for story places around Base
const POI_CACHE_TTL = 24 * 60 * 60 * 1000;
/** Stale cache is still used as a fallback when Overpass is unreachable. */
const STALE_TTL = 14 * 24 * 60 * 60 * 1000;
const STALE_DISTANCE = 1000;

interface PoiCache {
  center: { lat: number; lon: number };
  time: number;
  pois: Poi[];
  /** True if the distant shop search succeeded or was not needed (DES-26). */
  far?: boolean;
}

function isExpired(time: number, ttl: number, now: number): boolean {
  return typeof time !== 'number' || time > now || now - time > ttl;
}

function readCache(key: string): PoiCache | null {
  try {
    const c = JSON.parse(storage.get(key) ?? 'null');
    return c && Array.isArray(c.pois) && c.center ? c : null;
  } catch {
    return null;
  }
}

function readPoiCache(): PoiCache | null {
  return readCache(POI_CACHE_KEY);
}

/** Cached POIs if fresh and close enough to `pos`. Future timestamps are treated as expired. */
export function cachedPois(pos: { lat: number; lon: number }, now = Date.now()): Poi[] | null {
  const c = readPoiCache();
  if (!c) return null;
  if (isExpired(c.time, POI_CACHE_TTL, now)) return null;
  if (distance(c.center, pos) > REFETCH_DISTANCE) return null;
  return dedupeNearby(c.pois, c.center);
}

/** Old or slightly distant cache, used only when Overpass can't be reached. */
export function stalePois(pos: { lat: number; lon: number }, now = Date.now()): Poi[] | null {
  const c = readPoiCache();
  if (!c || c.pois.length === 0) return null;
  if (isExpired(c.time, STALE_TTL, now)) return null;
  if (distance(c.center, pos) > STALE_DISTANCE) return null;
  return dedupeNearby(c.pois, c.center);
}

export function cacheCenter(): { lat: number; lon: number } | null {
  return readPoiCache()?.center ?? null;
}

export function cacheFar(): boolean {
  return readPoiCache()?.far === true;
}

function mergeMissingShops(near: Poi[], candidates: Poi[], missing: Set<string>, center: { lat: number; lon: number }): Poi[] {
  const additions: Poi[] = [];
  for (const type of missing) {
    const matches = candidates
      .filter((p) => p.type === type)
      .sort((a, b) => distance(center, a) - distance(center, b));
    if (matches.length) additions.push(matches[0]);
  }
  return additions.length ? dedupeNearby([...near, ...additions], center) : near;
}

/**
 * Nearby search (500 m) followed by distant shops search (1000 m) for any missing
 * alchemist, emporium or armorer (DES-26).
 */
export async function fetchPois(pos: { lat: number; lon: number }, now = Date.now()): Promise<Poi[]> {
  const near = parseOverpass(await ask(buildQuery(pos.lat, pos.lon), 'places'), pos);
  const missing = FAR_SHOP_TYPES.filter((t) => !near.some((p) => p.type === t));
  let pois = near;
  let far = true;
  if (missing.length > 0) {
    try {
      const candidates = parseOverpass(await ask(buildShopQuery(pos.lat, pos.lon, missing, FAR_SHOP_RADIUS), 'places'), pos);
      pois = mergeMissingShops(near, candidates, new Set(missing), pos);
    } catch {
      far = false;
    }
  }
  storage.set(POI_CACHE_KEY, JSON.stringify({ center: pos, time: now, pois, far } satisfies PoiCache));
  return pois;
}

/** Retry only the distant shop search when the previous attempt left `far: false`. */
export async function fetchFarShops(pos: { lat: number; lon: number }, _now = Date.now()): Promise<Poi[] | null> {
  const c = readPoiCache();
  if (!c || c.far === true) return null;
  const missing = FAR_SHOP_TYPES.filter((t) => !c.pois.some((p) => p.type === t));
  if (missing.length === 0) {
    storage.set(POI_CACHE_KEY, JSON.stringify({ ...c, far: true } satisfies PoiCache));
    return c.pois;
  }
  try {
    const candidates = parseOverpass(await ask(buildShopQuery(pos.lat, pos.lon, missing, FAR_SHOP_RADIUS), 'places'), pos);
    const pois = mergeMissingShops(c.pois, candidates, new Set(missing), c.center);
    storage.set(POI_CACHE_KEY, JSON.stringify({ ...c, pois, far: true } satisfies PoiCache));
    return pois;
  } catch {
    return null;
  }
}

export function clearPoiCache(): void {
  storage.remove(POI_CACHE_KEY);
}

// ---------- story places search / caching (DES-26) ----------

/** Fresh story cache around `centre` (50 m tolerance, 24 h TTL, not in future). */
export function cachedStoryPois(centre: { lat: number; lon: number }, now = Date.now()): Poi[] | null {
  const c = readCache(STORY_CACHE_KEY);
  if (!c) return null;
  if (isExpired(c.time, POI_CACHE_TTL, now)) return null;
  if (distance(c.center, centre) > STORY_REFETCH_DISTANCE) return null;
  return dedupeNearby(c.pois, c.center);
}

/** Stale story cache for the same Base (50 m tolerance, up to 14 days, not in future). */
export function staleStoryPois(centre: { lat: number; lon: number }, now = Date.now()): Poi[] | null {
  const c = readCache(STORY_CACHE_KEY);
  if (!c || c.pois.length === 0) return null;
  if (isExpired(c.time, STALE_TTL, now)) return null;
  if (distance(c.center, centre) > STORY_REFETCH_DISTANCE) return null;
  return dedupeNearby(c.pois, c.center);
}

/** Fetches story places (1000 m, all types except hostile) and stores them in `poiStory.v1`. */
export async function fetchStoryPois(centre: { lat: number; lon: number }, now = Date.now()): Promise<Poi[]> {
  const pois = parseOverpass(await ask(buildStoryQuery(centre.lat, centre.lon, STORY_RADIUS), 'places'), centre)
    .filter((p) => p.type !== 'hostile');
  storage.set(STORY_CACHE_KEY, JSON.stringify({ center: centre, time: now, pois } satisfies PoiCache));
  return pois;
}

export function clearStoryPoiCache(): void {
  storage.remove(STORY_CACHE_KEY);
}

// ---------- roads loading / caching ----------

const ROADS_CACHE_KEY = 'urbanrpg.roads.v1';

interface RoadData {
  center: { lat: number; lon: number };
  time: number;
  lines: number[][];
}

let loadingRoads = false;
let roadsFailedAt = 0;
let latestRoadPos: { lat: number; lon: number } | null = null;

function readRoadCache(): RoadData | null {
  try {
    const c = JSON.parse(storage.get(ROADS_CACHE_KEY) ?? 'null');
    return c && Array.isArray(c.lines) && c.center ? c : null;
  } catch {
    return null;
  }
}

function usable(d: { center: { lat: number; lon: number } }, at: { lat: number; lon: number }): boolean {
  return distance(d.center, at) < ROADS.refetchDist;
}

export function resetRoadsRetry(): void {
  roadsFailedAt = 0;
}

/** Makes sure ways around `at` are loaded: from cache, else from Overpass (quietly, in background). */
export function ensureRoads(at: { lat: number; lon: number }, online: boolean, now = Date.now(), onLoaded?: () => void): void {
  latestRoadPos = { lat: at.lat, lon: at.lon };
  const index = getRoadIndex();
  if (index && usable(index, at)) return;
  const c = readRoadCache();
  if (c && usable(c, at) && (!isExpired(c.time, ROADS.ttl, now) || !online)) {
    setRoads(c.center, c.lines);
    return;
  }
  if (!online || loadingRoads || now - roadsFailedAt < ROADS.retryMs) {
    // keep whatever we have if it still covers us, stale cache included (not future)
    if (!index && c && usable(c, at) && typeof c.time === 'number' && c.time <= now) setRoads(c.center, c.lines);
    return;
  }
  loadingRoads = true;
  const center = { lat: at.lat, lon: at.lon };
  void (async () => {
    const q = buildRoadQuery(center.lat, center.lon);
    try {
      const lines = parseRoads(await ask(q, 'roads'));
      storage.set(ROADS_CACHE_KEY, JSON.stringify({ center, time: Date.now(), lines } satisfies RoadData));
      // DES-48: apply only if the player is still within 300 m of the requested centre.
      if (latestRoadPos && distance(latestRoadPos, center) <= 300) {
        setRoads(center, lines);
        onLoaded?.();
      }
    } catch (e) {
      if (!(e instanceof OverpassError && (e.reason === 'stopped' || e.reason === 'offline' || e.reason === 'waiting'))) {
        roadsFailedAt = Date.now();
      }
      console.warn(e);
    } finally {
      loadingRoads = false;
    }
  })();
}
