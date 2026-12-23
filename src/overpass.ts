import * as storage from './storage';

/**
 * Public Overpass instances, tried in order (the last one that worked goes first).
 * The main overpass-api.de instance discourages app use and has been overloaded /
 * strict (429, 406, 504) through 2026, so it is the last resort.
 * See https://wiki.openstreetmap.org/wiki/Overpass_API#Public_Overpass_API_instances
 */
export const ENDPOINTS = [
  'https://overpass.private.coffee/api/interpreter',
  'https://ovp.dresel.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter',
];
const ENDPOINT_KEY = 'urbanrpg.poiEndpoint';
const BACKOFF_KEY = 'urbanrpg.poiBackoff';
/** Wait after 1, 2, 3, 4, 5+ consecutive failed rounds. */
const BACKOFF_MS = [60_000, 2 * 60_000, 5 * 60_000, 10 * 60_000, 15 * 60_000];
const REQUEST_TIMEOUT = 20000;

interface Backoff {
  failures: number;
  until: number;
}

function readBackoff(): Backoff {
  try {
    const b = JSON.parse(storage.get(BACKOFF_KEY) ?? 'null');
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

export function noteFailure(): void {
  const failures = readBackoff().failures + 1;
  storage.set(BACKOFF_KEY, JSON.stringify({ failures, until: Date.now() + backoffDelay(failures) }));
}

export function resetPoiBackoff(): void {
  storage.remove(BACKOFF_KEY);
}

export function saveEndpoint(url: string): void {
  storage.set(ENDPOINT_KEY, url);
}

export function endpointOrder(): string[] {
  const last = storage.get(ENDPOINT_KEY);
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
