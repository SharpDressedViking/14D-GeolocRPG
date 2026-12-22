import { endpointOrder, query } from './pois';
import { distance } from './util';

/**
 * Walkable ways around the player (OpenStreetMap, via Overpass), used only so that
 * wandering enemies follow streets and paths instead of crossing buildings, water or rails.
 * Without data (offline, first load, servers down) enemies simply wander freely.
 */
export const ROADS = {
  radius: 600, // metres fetched around the player
  refetchDist: 300, // fetch again once this far from the last centre
  offroad: 8, // metres a group may drift from a way's centre line (sidewalks, small squares)
  ttl: 7 * 24 * 60 * 60 * 1000,
  retryMs: 5 * 60 * 1000, // after a failed fetch
  cell: 40, // metres, spatial index grid
};

const CACHE_KEY = 'urbanrpg.roads.v1';
const WALKABLE =
  'footway|pedestrian|path|living_street|residential|service|unclassified|tertiary|tertiary_link|secondary|secondary_link|primary|primary_link|cycleway|steps|road';

/** A polyline as flat [lat, lon, lat, lon, ...]. */
type Line = number[];
interface RoadData {
  center: { lat: number; lon: number };
  time: number;
  lines: Line[];
}

export function buildRoadQuery(lat: number, lon: number, r = ROADS.radius): string {
  return `[out:json][timeout:20];
way["highway"~"^(${WALKABLE})$"]["access"!~"^(private|no)$"](around:${r},${lat.toFixed(6)},${lon.toFixed(6)});
out geom qt;`;
}

export function parseRoads(json: any): Line[] {
  const lines: Line[] = [];
  for (const el of json?.elements ?? []) {
    if (el.type !== 'way' || !Array.isArray(el.geometry) || el.geometry.length < 2) continue;
    const l: Line = [];
    for (const g of el.geometry) l.push(Math.round(g.lat * 1e6) / 1e6, Math.round(g.lon * 1e6) / 1e6);
    lines.push(l);
  }
  return lines;
}

// ---------- spatial index in local metres ----------

interface Seg { ax: number; ay: number; bx: number; by: number }

export class RoadIndex {
  private cells = new Map<string, Seg[]>();
  private all: Seg[] = [];
  private lat0: number;
  private lon0: number;
  private kx: number;
  private ky = 111_320;
  readonly segments: number;

  constructor(readonly center: { lat: number; lon: number }, lines: Line[]) {
    this.lat0 = center.lat;
    this.lon0 = center.lon;
    this.kx = 111_320 * Math.cos((center.lat * Math.PI) / 180);
    let n = 0;
    for (const l of lines) {
      for (let i = 0; i + 3 < l.length; i += 2) {
        const [ax, ay] = this.xy(l[i], l[i + 1]);
        const [bx, by] = this.xy(l[i + 2], l[i + 3]);
        const s = { ax, ay, bx, by };
        this.all.push(s);
        const c = ROADS.cell;
        const pad = ROADS.offroad + 2;
        for (let cx = Math.floor((Math.min(ax, bx) - pad) / c); cx <= Math.floor((Math.max(ax, bx) + pad) / c); cx++) {
          for (let cy = Math.floor((Math.min(ay, by) - pad) / c); cy <= Math.floor((Math.max(ay, by) + pad) / c); cy++) {
            const k = `${cx},${cy}`;
            const arr = this.cells.get(k);
            if (arr) arr.push(s);
            else this.cells.set(k, [s]);
          }
        }
        n++;
      }
    }
    this.segments = n;
  }

  private xy(lat: number, lon: number): [number, number] {
    return [(lon - this.lon0) * this.kx, (lat - this.lat0) * this.ky];
  }

  /** Nearest point on a way within about one grid cell (40 m), or null if none is that close. */
  nearest(p: { lat: number; lon: number }): { dist: number; lat: number; lon: number; bearing: number } | null {
    const [x, y] = this.xy(p.lat, p.lon);
    const cx = Math.floor(x / ROADS.cell);
    const cy = Math.floor(y / ROADS.cell);
    let best: { dist: number; x: number; y: number; s: Seg } | null = null;
    const scan = (segs: Seg[] | undefined) => {
      for (const s of segs ?? []) {
        const dx = s.bx - s.ax;
        const dy = s.by - s.ay;
        const len2 = dx * dx + dy * dy;
        const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - s.ax) * dx + (y - s.ay) * dy) / len2)) : 0;
        const qx = s.ax + t * dx;
        const qy = s.ay + t * dy;
        const d = Math.hypot(x - qx, y - qy);
        if (!best || d < best.dist) best = { dist: d, x: qx, y: qy, s };
      }
    };
    // own cell holds every way within `offroad`; neighbours only matter for groups off the network
    scan(this.cells.get(`${cx},${cy}`));
    if (!best || (best as { dist: number }).dist > ROADS.offroad) {
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (i || j) scan(this.cells.get(`${cx + i},${cy + j}`));
    }
    const b = best as { dist: number; x: number; y: number; s: Seg } | null;
    if (!b) return null;
    return {
      dist: b.dist,
      lat: this.lat0 + b.y / this.ky,
      lon: this.lon0 + b.x / this.kx,
      // compass bearing of the segment (0 = north), radians
      bearing: Math.atan2(b.s.bx - b.s.ax, b.s.by - b.s.ay),
    };
  }

  /**
   * A random point on a walkable way between `min` and `max` metres from `from` (story spots, user 21/12:
   * they must be reachable). Longer segments are likelier, so points spread evenly along the network.
   */
  randomPoint(from: { lat: number; lon: number }, min: number, max: number, rng: () => number = Math.random): { lat: number; lon: number } | null {
    const [fx, fy] = this.xy(from.lat, from.lon);
    const pts: [number, number][] = [];
    for (const s of this.all) {
      const len = Math.hypot(s.bx - s.ax, s.by - s.ay);
      const n = Math.max(1, Math.round(len / 20)); // a sample every ~20 m
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const x = s.ax + t * (s.bx - s.ax);
        const y = s.ay + t * (s.by - s.ay);
        const d = Math.hypot(x - fx, y - fy);
        if (d >= min && d <= max) pts.push([x, y]);
      }
    }
    if (!pts.length) return null;
    const [x, y] = pts[Math.floor(rng() * pts.length)];
    return { lat: this.lat0 + y / this.ky, lon: this.lon0 + x / this.kx };
  }

  /** True when p is on (or close enough to) a walkable way. */
  walkable(p: { lat: number; lon: number }): boolean {
    const n = this.nearest(p);
    return !!n && n.dist <= ROADS.offroad;
  }
}

// ---------- loading / caching ----------

let index: RoadIndex | null = null;
let loading = false;
let failedAt = 0;

function readCache(): RoadData | null {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null');
    return c && Array.isArray(c.lines) && c.center ? c : null;
  } catch {
    return null;
  }
}

function usable(d: { center: { lat: number; lon: number } }, at: { lat: number; lon: number }): boolean {
  return distance(d.center, at) < ROADS.refetchDist;
}

/** The road index around `at`, if any is loaded (null = enemies wander freely). */
export function roadsNear(at: { lat: number; lon: number }): RoadIndex | null {
  if (index && distance(index.center, at) < ROADS.radius - 250) return index;
  return null;
}

/**
 * The road index if it covers `p` well enough to tell whether a walkable way is near it (story places,
 * which can be up to 1 km from the player). Null = unknown, don't judge.
 */
export function roadsCovering(p: { lat: number; lon: number }): RoadIndex | null {
  return index && index.segments > 0 && distance(index.center, p) < ROADS.radius - 60 ? index : null;
}

/**
 * A point on a walkable way `min`-`max` metres from `at`, when the ways there are known; else a point
 * in a random direction (checked later with `snapOffStreet`). Tutorial places and enemies (user, 22/12).
 */
export function spotNear(at: { lat: number; lon: number }, min: number, max: number, rng: () => number = Math.random, avoid?: { lat: number; lon: number } | null): { lat: number; lon: number; onWay: boolean } {
  const idx = roadsCovering(at);
  for (let i = 0; i < 8 && idx; i++) {
    const p = idx.randomPoint(at, min, max, rng);
    if (!p) break;
    if (!avoid || distance(p, avoid) >= 40) return { ...p, onWay: true };
  }
  for (let i = 0; i < 8; i++) {
    const d = min + rng() * (max - min);
    const a = rng() * 2 * Math.PI;
    const k = 111_320;
    const p = { lat: at.lat + (d * Math.cos(a)) / k, lon: at.lon + (d * Math.sin(a)) / (k * Math.cos((at.lat * Math.PI) / 180)) };
    if (!avoid || distance(p, avoid) >= 40 || i === 7) return { ...p, onWay: false };
  }
  return { ...at, onWay: false };
}

/**
 * For something placed before the ways were known: null while they still aren't (check again later),
 * else where it should be: on the nearest way when one is within `reach`, otherwise `fallback()`
 * (a field, a fenced yard: pick somewhere else).
 */
export function reachablePoint<T extends { lat: number; lon: number }>(p: T, fallback: () => { lat: number; lon: number }, reach = 60): { lat: number; lon: number } | null {
  const idx = roadsCovering(p);
  if (!idx) return null;
  const n = idx.nearest(p);
  if (n && n.dist <= reach) return n.dist > 8 ? { lat: n.lat, lon: n.lon } : { lat: p.lat, lon: p.lon };
  return fallback();
}

/** True only when the ways around `p` are known and none is within `reach` metres (a field, a fenced yard). */
export function knownOffStreet(p: { lat: number; lon: number }, reach = 60): boolean {
  const idx = roadsCovering(p);
  if (!idx) return false;
  const n = idx.nearest(p);
  return !n || n.dist > reach;
}

/** Test hook. */
export function setRoads(center: { lat: number; lon: number } | null, lines: Line[] = []): void {
  index = center ? new RoadIndex(center, lines) : null;
}

/** Makes sure ways around `at` are loaded: from cache, else from Overpass (quietly, in background). */
export function ensureRoads(at: { lat: number; lon: number }, online: boolean, now = Date.now()): void {
  if (index && usable(index, at)) return;
  const c = readCache();
  if (c && usable(c, at) && (now - c.time < ROADS.ttl || !online)) {
    index = new RoadIndex(c.center, c.lines);
    return;
  }
  if (!online || loading || now - failedAt < ROADS.retryMs) {
    // keep whatever we have if it still covers us, stale cache included
    if (!index && c && usable(c, at)) index = new RoadIndex(c.center, c.lines);
    return;
  }
  loading = true;
  const center = { lat: at.lat, lon: at.lon };
  void (async () => {
    const q = buildRoadQuery(center.lat, center.lon);
    for (const url of endpointOrder()) {
      try {
        const lines = parseRoads(await query(url, q));
        index = new RoadIndex(center, lines);
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify({ center, time: Date.now(), lines } satisfies RoadData));
        } catch {
          // storage full: keep them in memory only
        }
        loading = false;
        return;
      } catch (e) {
        console.warn(e);
      }
    }
    failedAt = Date.now();
    loading = false;
  })();
}
