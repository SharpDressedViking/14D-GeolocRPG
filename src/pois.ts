import { PLACES, kindFromTags, placeTypeFromTags } from './data/places';
import type { PlaceType, Poi } from './types';
import { distance, offset } from './util';

export const POI_RADIUS = 500;
export const REFETCH_DISTANCE = 250;
const CACHE_KEY = 'urbanrpg.poiCache.v3'; // v3: restaurants & ice cream as taverns
const CACHE_TTL = 24 * 60 * 60 * 1000;
const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
/** Max places kept per type (nearest first), so busy areas stay readable. */
const PER_TYPE_CAP: Record<PlaceType, number> = {
  tavern: 12, alchemist: 5, emporium: 8, armorer: 5, guild: 5, travel: 8, hostile: 6,
};

interface Cache {
  center: { lat: number; lon: number };
  time: number;
  pois: Poi[];
}

export function buildQuery(lat: number, lon: number, r = POI_RADIUS): string {
  const a = `(around:${r},${lat.toFixed(6)},${lon.toFixed(6)})`;
  return `[out:json][timeout:25];
(
  nwr["amenity"~"^(cafe|bar|pub|restaurant|ice_cream|pharmacy|bank|post_office|parking)$"]${a};
  nwr["shop"~"^(ice_cream|chemist|supermarket|convenience|bakery|hardware|tobacco|stationery)$"]${a};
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
  return capPerType(out, center);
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
  return c.pois;
}

export function cacheCenter(): { lat: number; lon: number } | null {
  return readCache()?.center ?? null;
}

export async function fetchPois(pos: { lat: number; lon: number }): Promise<Poi[]> {
  const query = buildQuery(pos.lat, pos.lon);
  let lastErr: unknown;
  for (const url of ENDPOINTS) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 30000);
      const res = await fetch(url, {
        method: 'POST',
        body: new URLSearchParams({ data: query }),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
      const pois = parseOverpass(await res.json(), pos);
      localStorage.setItem(CACHE_KEY, JSON.stringify({ center: pos, time: Date.now(), pois } satisfies Cache));
      return pois;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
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
