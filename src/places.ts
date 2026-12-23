import { ask } from './overpass';
import { buildQuery, dedupeNearby, parseOverpass, REFETCH_DISTANCE } from './pois';
import { buildRoadQuery, getRoadIndex, parseRoads, ROADS, setRoads } from './roads';
import * as storage from './storage';
import type { Poi } from './types';
import { distance } from './util';

const POI_CACHE_KEY = 'urbanrpg.poiCache.v5'; // v5: places thinned by spacing over the whole area, no per-type count cap
const POI_CACHE_TTL = 24 * 60 * 60 * 1000;
/** Stale cache is still used as a fallback when Overpass is unreachable. */
const STALE_TTL = 14 * 24 * 60 * 60 * 1000;
const STALE_DISTANCE = 1000;

interface PoiCache {
  center: { lat: number; lon: number };
  time: number;
  pois: Poi[];
}

function readPoiCache(): PoiCache | null {
  try {
    const c = JSON.parse(storage.get(POI_CACHE_KEY) ?? 'null');
    return c && Array.isArray(c.pois) ? c : null;
  } catch {
    return null;
  }
}

/** Cached POIs if fresh and close enough to `pos`. */
export function cachedPois(pos: { lat: number; lon: number }): Poi[] | null {
  const c = readPoiCache();
  if (!c) return null;
  if (Date.now() - c.time > POI_CACHE_TTL) return null;
  if (distance(c.center, pos) > REFETCH_DISTANCE) return null;
  return dedupeNearby(c.pois, c.center);
}

/** Old or slightly distant cache, used only when Overpass can't be reached. */
export function stalePois(pos: { lat: number; lon: number }): Poi[] | null {
  const c = readPoiCache();
  if (!c || c.pois.length === 0) return null;
  if (Date.now() - c.time > STALE_TTL) return null;
  if (distance(c.center, pos) > STALE_DISTANCE) return null;
  return dedupeNearby(c.pois, c.center);
}

export function cacheCenter(): { lat: number; lon: number } | null {
  return readPoiCache()?.center ?? null;
}

/** One round over all endpoints via the single-flight Overpass transport. */
export async function fetchPois(pos: { lat: number; lon: number }): Promise<Poi[]> {
  const q = buildQuery(pos.lat, pos.lon);
  const pois = parseOverpass(await ask(q, 'places'), pos);
  storage.set(POI_CACHE_KEY, JSON.stringify({ center: pos, time: Date.now(), pois } satisfies PoiCache));
  return pois;
}

export function clearPoiCache(): void {
  storage.remove(POI_CACHE_KEY);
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

/** Makes sure ways around `at` are loaded: from cache, else from Overpass (quietly, in background). */
export function ensureRoads(at: { lat: number; lon: number }, online: boolean, now = Date.now()): void {
  const index = getRoadIndex();
  if (index && usable(index, at)) return;
  const c = readRoadCache();
  if (c && usable(c, at) && (now - c.time < ROADS.ttl || !online)) {
    setRoads(c.center, c.lines);
    return;
  }
  if (!online || loadingRoads || now - roadsFailedAt < ROADS.retryMs) {
    // keep whatever we have if it still covers us, stale cache included
    if (!index && c && usable(c, at)) setRoads(c.center, c.lines);
    return;
  }
  loadingRoads = true;
  const center = { lat: at.lat, lon: at.lon };
  void (async () => {
    const q = buildRoadQuery(center.lat, center.lon);
    try {
      const lines = parseRoads(await ask(q, 'roads'));
      setRoads(center, lines);
      storage.set(ROADS_CACHE_KEY, JSON.stringify({ center, time: Date.now(), lines } satisfies RoadData));
    } catch (e) {
      roadsFailedAt = Date.now();
      console.warn(e);
    } finally {
      loadingRoads = false;
    }
  })();
}
