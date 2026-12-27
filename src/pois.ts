import { PLACES, kindFromTags, placeTypeFromTags } from './data/places';
import type { PlaceType, Poi } from './types';
import { distance, offset } from './util';

export const POI_RADIUS = 500;
export const FAR_SHOP_RADIUS = 1000;
export const FAR_SHOP_TYPES: PlaceType[] = ['alchemist', 'emporium', 'armorer'];
export const STORY_RADIUS = 1000;
export const STORY_REFETCH_DISTANCE = 50;
export const REFETCH_DISTANCE = 250;

const TYPE_FILTERS: Record<Exclude<PlaceType, 'hostile'>, string[]> = {
  tavern: ['nwr["amenity"~"^(cafe|bar|pub|restaurant|ice_cream)$"]', 'nwr["shop"="ice_cream"]'],
  alchemist: ['nwr["amenity"="pharmacy"]', 'nwr["shop"~"^(chemist|herbalist|cosmetics|medical_supply|health_food)$"]'],
  emporium: ['nwr["shop"~"^(supermarket|convenience|bakery)$"]'],
  armorer: ['nwr["shop"~"^(hardware|doityourself|tobacco|stationery|newsagent|kiosk|bicycle|sports|outdoor)$"]'],
  guild: ['nwr["amenity"~"^(bank|post_office)$"]'],
  travel: ['node["highway"="bus_stop"]', 'nwr["railway"="station"]'],
};

/** Overpass query for distant missing shops (DES-26: 1000 m, only requested types). */
export function buildShopQuery(lat: number, lon: number, types: PlaceType[], r = FAR_SHOP_RADIUS): string {
  const a = `(around:${r},${lat.toFixed(6)},${lon.toFixed(6)})`;
  const lines = types
    .filter((t): t is Exclude<PlaceType, 'hostile'> => t !== 'hostile')
    .flatMap((t) => TYPE_FILTERS[t].map((f) => `  ${f}${a};`));
  return `[out:json][timeout:15];\n(\n${lines.join('\n')}\n);\nout center tags;`;
}

/** Overpass query for story places (DES-26: 1000 m around Base/player, all types except hostile). */
export function buildStoryQuery(lat: number, lon: number, r = STORY_RADIUS): string {
  const a = `(around:${r},${lat.toFixed(6)},${lon.toFixed(6)})`;
  const lines = (Object.keys(TYPE_FILTERS) as Exclude<PlaceType, 'hostile'>[])
    .flatMap((t) => TYPE_FILTERS[t].map((f) => `  ${f}${a};`));
  return `[out:json][timeout:15];\n(\n${lines.join('\n')}\n);\nout center tags;`;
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
  return dedupeNearby(out, center);
}

/** Two places of the same type closer than this are merged into one (e.g. three bars on one corner). */
export const SAME_TYPE_MIN_GAP = 50;
/**
 * Minimum distance between two places of the same type. Real cities have a bar, a café and a shop on every
 * corner: spacing keeps the map readable with the same density everywhere (user, 20/12: a count cap per type
 * kept only the places nearest to where they were loaded, leaving streets further away with bus stops only).
 */
export const MIN_GAP_BY_TYPE: Partial<Record<PlaceType, number>> = {
  tavern: 120, emporium: 150, alchemist: 150, armorer: 150, guild: 120, travel: 100, hostile: 150,
};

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
