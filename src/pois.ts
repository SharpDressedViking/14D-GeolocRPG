import { PLACES, kindFromTags, placeTypeFromTags } from './data/places';
import type { PlaceType, Poi } from './types';
import { distance, offset } from './util';

export const POI_RADIUS = 500;
export const REFETCH_DISTANCE = 250;
const CACHE_KEY = 'urbanrpg.poiCache.v4'; // v4: more shop kinds for Armorers/Alchemists, fewer taverns
const CACHE_TTL = 24 * 60 * 60 * 1000;
/** Stale cache is still used as a fallback when Overpass is unreachable. */
const STALE_TTL = 14 * 24 * 60 * 60 * 1000;
const STALE_DISTANCE = 1000;
/**
 * Public Overpass instances, tried in order (the last one that worked goes first).
 * The main overpass-api.de instance discourages app use and has been overloaded /
 * strict (429, 406, 504) through 2026, so it is the last resort.
 * See https://wiki.openstreetmap.org/wiki/Overpass_API#Public_Overpass_API_instances
 */
export const ENDPOINTS = [
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.vk.com/osm/tools/overpass/api/interpreter',
  'https://ovp.dresel.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter',
];
const ENDPOINT_KEY = 'urbanrpg.poiEndpoint';
const BACKOFF_KEY = 'urbanrpg.poiBackoff';
/** Wait after 1, 2, 3, 4, 5+ consecutive failed rounds. */
const BACKOFF_MS = [60_000, 2 * 60_000, 5 * 60_000, 10 * 60_000, 15 * 60_000];
const REQUEST_TIMEOUT = 20000;
/** Max places kept per type (nearest first), so busy areas stay readable. */
const PER_TYPE_CAP: Record<PlaceType, number> = {
  tavern: 6, alchemist: 6, emporium: 8, armorer: 6, guild: 5, travel: 8, hostile: 6,
};

interface Cache {
  center: { lat: number; lon: number };
  time: number;
  pois: Poi[];
}

export function buildQuery(lat: number, lon: number, r = POI_RADIUS): string {
  const a = `(around:${r},${lat.toFixed(6)},${lon.toFixed(6)})`;
  return `[out:json][timeout:15];
(
  nwr["amenity"~"^(cafe|bar|pub|restaurant|ice_cream|pharmacy|bank|post_office|parking)$"]${a};
  nwr["shop"~"^(ice_cream|chemist|herbalist|cosmetics|medical_supply|health_food|supermarket|convenience|bakery|hardware|doityourself|tobacco|stationery|newsagent|kiosk|bicycle|sports|outdoor)$"]${a};
  node["highway"="bus_stop"]${a};
  nwr["railway"="station"]${a};
  nwr["landuse"="industrial"]${a};
  nwr["leisure"="park"]${a};
);
out center tags;`;
}

const UNNAMED: Record<PlaceType, string> = {
  tavern: 'Nameless Bar', alchemist: 'Anonymous Pharmacy', emporium: 'Corner Shop', armorer: 'Dusty Hardware Store',
  guild: 'Branch Office', travel: 'Unnamed Stop', hostile: 'Suspicious Area',
};

export function parseOverpass(json: any, center: { lat: number; lon: number }): Poi[] {
  const out: Poi[] = [];
  for (const el of json?.elements ?? []) {
    const tags = el.tags ?? {};
    const type = placeTypeFromTags(tags);
    if (!type) continue;
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (typeof lat !== 'number' || typeof lon !== 'number') continue;
    let name: string = tags.name ?? '';
    if (!name) {
      if (tags.amenity === 'parking') name = 'Parking Lot';
      else if (tags.landuse === 'industrial') name = 'Industrial Wasteland';
      else name = UNNAMED[type];
    } else if (type === 'travel' && tags.highway === 'bus_stop') {
      // In OSM (esp. Italy) bus stops are often named after a nearby landmark
      // ("Poste", "Farmacia ..."): make it obvious this is the stop, not the landmark.
      name = `Stop: ${name}`;
    }
    out.push({ id: `${el.type}/${el.id}`, name, type, kind: kindFromTags(tags), lat, lon });
  }
  return capPerType(dedupeNearby(out, center), center);
}

/** Two places of the same type closer than this are merged into one (e.g. three bars on one corner). */
export const SAME_TYPE_MIN_GAP = 50;
/** Taverns are everywhere in real cities (every bar, café, restaurant): keep them further apart. */
export const MIN_GAP_BY_TYPE: Partial<Record<PlaceType, number>> = { tavern: 120 };

/**
 * Keeps at most one place of each type within SAME_TYPE_MIN_GAP metres.
 * Real names beat generic ones, then the place nearest to `center` wins.
 */
export function dedupeNearby(pois: Poi[], center: { lat: number; lon: number }): Poi[] {
  const generic = new Set<string>([...Object.values(UNNAMED), 'Parking Lot', 'Industrial Wasteland']);
  const ranked = pois
    .map((p) => ({ p, named: generic.has(p.name) ? 1 : 0, d: distance(center, p) }))
    .sort((a, b) => a.named - b.named || a.d - b.d)
    .map((x) => x.p);
  const kept: Poi[] = [];
  for (const p of ranked) {
    const gap = MIN_GAP_BY_TYPE[p.type] ?? SAME_TYPE_MIN_GAP;
    if (kept.some((k) => k.type === p.type && distance(k, p) < gap)) continue;
    kept.push(p);
  }
  return kept;
}

function capPerType(pois: Poi[], center: { lat: number; lon: number }): Poi[] {
  const sorted = pois
    .map((p) => ({ p, d: distance(center, p) }))
    .sort((a, b) => a.d - b.d)
    .map((x) => x.p);
  const counts: Partial<Record<PlaceType, number>> = {};
  return sorted.filter((p) => {
    counts[p.type] = (counts[p.type] ?? 0) + 1;
    return counts[p.type]! <= PER_TYPE_CAP[p.type];
  });
}

function readCache(): Cache | null {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null');
    return c && Array.isArray(c.pois) ? c : null;
  } catch {
    return null;
  }
}

/** Cached POIs if fresh and close enough to `pos`. */
export function cachedPois(pos: { lat: number; lon: number }): Poi[] | null {
  const c = readCache();
  if (!c) return null;
  if (Date.now() - c.time > CACHE_TTL) return null;
  if (distance(c.center, pos) > REFETCH_DISTANCE) return null;
  return dedupeNearby(c.pois, c.center);
}

/** Old or slightly distant cache, used only when Overpass can't be reached. */
export function stalePois(pos: { lat: number; lon: number }): Poi[] | null {
  const c = readCache();
  if (!c || c.pois.length === 0) return null;
  if (Date.now() - c.time > STALE_TTL) return null;
  if (distance(c.center, pos) > STALE_DISTANCE) return null;
  return dedupeNearby(c.pois, c.center);
}

export function cacheCenter(): { lat: number; lon: number } | null {
  return readCache()?.center ?? null;
}

interface Backoff {
  failures: number;
  until: number;
}

function readBackoff(): Backoff {
  try {
    const b = JSON.parse(localStorage.getItem(BACKOFF_KEY) ?? 'null');
    if (b && typeof b.failures === 'number' && typeof b.until === 'number') return b;
  } catch {
    /* ignore */
  }
  return { failures: 0, until: 0 };
}

/** ms until the next Overpass attempt is allowed (0 = now). Survives reloads. */
export function poiRetryIn(now = Date.now()): number {
  return Math.max(0, readBackoff().until - now);
}

export function backoffDelay(failures: number): number {
  return BACKOFF_MS[Math.min(Math.max(failures, 1), BACKOFF_MS.length) - 1];
}

function noteFailure(): void {
  const failures = readBackoff().failures + 1;
  localStorage.setItem(BACKOFF_KEY, JSON.stringify({ failures, until: Date.now() + backoffDelay(failures) }));
}

export function resetPoiBackoff(): void {
  localStorage.removeItem(BACKOFF_KEY);
}

export function endpointOrder(): string[] {
  const last = localStorage.getItem(ENDPOINT_KEY);
  return last && ENDPOINTS.includes(last) ? [last, ...ENDPOINTS.filter((u) => u !== last)] : [...ENDPOINTS];
}

export async function query(url: string, data: string): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT);
  try {
    const res = await fetch(url, {
      method: 'POST',
      body: new URLSearchParams({ data }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`Overpass HTTP ${res.status} at ${url}`);
    const text = await res.text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`Overpass non-JSON reply at ${url}`);
    }
    // Overpass can answer 200 with a runtime error and partial/empty data.
    if (typeof json?.remark === 'string' && /runtime error|timed out|out of memory/i.test(json.remark)) {
      throw new Error(`Overpass ${json.remark} at ${url}`);
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

/** One round over all endpoints. On total failure, records a backoff and throws. */
export async function fetchPois(pos: { lat: number; lon: number }): Promise<Poi[]> {
  const q = buildQuery(pos.lat, pos.lon);
  const errors: string[] = [];
  for (const url of endpointOrder()) {
    try {
      const pois = parseOverpass(await query(url, q), pos);
      localStorage.setItem(CACHE_KEY, JSON.stringify({ center: pos, time: Date.now(), pois } satisfies Cache));
      localStorage.setItem(ENDPOINT_KEY, url);
      resetPoiBackoff();
      return pois;
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  noteFailure();
  throw new Error(errors.join(' | '));
}

export function clearPoiCache(): void {
  localStorage.removeItem(CACHE_KEY);
}

/** Debug: a fixed set of fake places around a point, one or two of each type. */
export function fakePois(center: { lat: number; lon: number }): Poi[] {
  const spec: [PlaceType, string, number, number, string?][] = [
    ['tavern', 'The Leaky Espresso', 60, 40, 'Bar'],
    ['tavern', 'Bar Sport Eternal', -180, 220, 'Pub'],
    ['tavern', 'Trattoria Da Nonna Wi-Fi', 150, 300, 'Restaurant'],
    ['alchemist', 'Pharmacy of the Green Cross', 120, -90, 'Pharmacy'],
    ['emporium', 'Mini Market 24/7-ish', -70, -110, 'Convenience store'],
    ['emporium', 'Forno Antico', -260, 120, 'Bakery'],
    ['armorer', 'Tobacconist & Ironmongery', 200, 150, 'Hardware store'],
    ['guild', 'Post Office (Queue Since 1998)', -220, -40, 'Post office'],
    ['guild', 'Bank of Small Fees', 260, -200, 'Bank'],
    ['travel', 'Bus Stop Line 90', 30, -200, 'Bus stop'],
    ['travel', 'Central-ish Station', -300, 250, 'Station'],
    ['hostile', 'Multi-Storey Car Park', 320, 60, 'Parking'],
    ['hostile', 'Abandoned Park', -150, 330, 'Park'],
  ];
  return spec.map(([type, name, n, e, kind], i) => ({
    id: `fake/${i}`,
    name,
    type,
    kind,
    fake: true,
    ...offset(center, n, e),
  }));
}

export function placeLabel(p: Poi): string {
  return `${PLACES[p.type].icon} ${p.name}`;
}
