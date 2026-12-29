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
/** Wait after 1, 2, 3, 4, 5+ consecutive failed rounds for places. */
const BACKOFF_MS = [60_000, 2 * 60_000, 5 * 60_000, 10 * 60_000, 15 * 60_000];
const MAX_BACKOFF_MS = BACKOFF_MS[BACKOFF_MS.length - 1];
const ROADS_BACKOFF_MS = 5 * 60_000;
const REQUEST_TIMEOUT = 20_000;

export type OverpassGroup = 'places' | 'roads';
export type OverpassErrorReason = 'offline' | 'waiting' | 'failed' | 'stopped';

export class OverpassError extends Error {
  constructor(
    readonly reason: OverpassErrorReason,
    message = `Overpass ${reason}`,
  ) {
    super(message);
    this.name = 'OverpassError';
  }
}

interface Backoff {
  failures: number;
  until: number;
}

let roadsUntil = 0;

function readBackoff(): Backoff {
  try {
    const b = JSON.parse(storage.get(BACKOFF_KEY) ?? 'null');
    if (b && typeof b.failures === 'number' && typeof b.until === 'number') return b;
  } catch {
    /* ignore */
  }
  return { failures: 0, until: 0 };
}

export function backoffDelay(failures: number): number {
  return BACKOFF_MS[Math.min(Math.max(failures, 1), BACKOFF_MS.length) - 1];
}

/** ms until the next Overpass attempt is allowed for `group` (0 = now). */
export function retryIn(group: OverpassGroup, now = Date.now()): number {
  if (group === 'roads') {
    if (roadsUntil > now + ROADS_BACKOFF_MS) {
      roadsUntil = now + ROADS_BACKOFF_MS;
    }
    return Math.max(0, roadsUntil - now);
  }
  const b = readBackoff();
  if (b.until > now + MAX_BACKOFF_MS) {
    b.until = now + MAX_BACKOFF_MS;
    storage.set(BACKOFF_KEY, JSON.stringify(b));
  }
  return Math.max(0, b.until - now);
}

/** Clears the backoff wait for `group`. */
export function resetRetry(group: OverpassGroup): void {
  if (group === 'roads') {
    roadsUntil = 0;
    return;
  }
  storage.remove(BACKOFF_KEY);
}

function noteFailure(group: OverpassGroup): void {
  if (group === 'roads') {
    roadsUntil = Date.now() + ROADS_BACKOFF_MS;
    return;
  }
  const failures = readBackoff().failures + 1;
  storage.set(BACKOFF_KEY, JSON.stringify({ failures, until: Date.now() + backoffDelay(failures) }));
}

function saveEndpoint(url: string): void {
  storage.set(ENDPOINT_KEY, url);
}

function endpointOrder(): string[] {
  const last = storage.get(ENDPOINT_KEY);
  return last && ENDPOINTS.includes(last) ? [last, ...ENDPOINTS.filter((u) => u !== last)] : [...ENDPOINTS];
}

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

interface QueueEntry {
  query: string;
  group: OverpassGroup;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
}

const queue: QueueEntry[] = [];
let running = false;
let activeAbort: AbortController | null = null;
let activeStopped = false;

async function fetchOne(url: string, data: string, parentSignal: AbortSignal): Promise<unknown> {
  const ctrl = new AbortController();
  const onParentAbort = () => ctrl.abort();
  if (parentSignal.aborted) {
    throw new OverpassError('stopped');
  }
  parentSignal.addEventListener('abort', onParentAbort, { once: true });
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT);
  try {
    const res = await fetch(url, {
      method: 'POST',
      body: new URLSearchParams({ data }),
      signal: ctrl.signal,
    });
    if (parentSignal.aborted) throw new OverpassError('stopped');
    if (!res.ok) throw new Error(`Overpass HTTP ${res.status} at ${url}`);
    const text = await res.text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`Overpass non-JSON reply at ${url}`);
    }
    // Overpass can answer 200 with an error remark and partial/empty data (DES-25).
    if (typeof json?.remark === 'string' && json.remark.trim().length > 0) {
      throw new Error(`Overpass ${json.remark} at ${url}`);
    }
    return json;
  } finally {
    clearTimeout(timer);
    parentSignal.removeEventListener('abort', onParentAbort);
  }
}

async function runQueue(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (queue.length > 0) {
      const entry = queue.shift()!;
      if (isOffline()) {
        entry.reject(new OverpassError('offline'));
        continue;
      }
      if (retryIn(entry.group) > 0) {
        entry.reject(new OverpassError('waiting'));
        continue;
      }
      const roundAbort = new AbortController();
      activeAbort = roundAbort;
      activeStopped = false;
      let succeeded = false;
      const errors: string[] = [];
      for (const url of endpointOrder()) {
        if (activeStopped) break;
        try {
          const json = await fetchOne(url, entry.query, roundAbort.signal);
          if (activeStopped) break;
          saveEndpoint(url);
          resetRetry(entry.group);
          entry.resolve(json);
          succeeded = true;
          break;
        } catch (e) {
          if (activeStopped) break;
          errors.push(e instanceof Error ? e.message : String(e));
        }
      }
      activeAbort = null;
      if (activeStopped) {
        entry.reject(new OverpassError('stopped'));
      } else if (!succeeded) {
        noteFailure(entry.group);
        entry.reject(new OverpassError('failed', errors.join(' | ')));
      }
    }
  } finally {
    running = false;
  }
}

/**
 * Single-flight Overpass POST transport (DES-25).
 * Rejects with OverpassError whose reason is one of: 'offline' | 'waiting' | 'failed' | 'stopped'.
 */
export function ask(query: string, group: OverpassGroup): Promise<unknown> {
  if (isOffline()) return Promise.reject(new OverpassError('offline'));
  if (retryIn(group) > 0) return Promise.reject(new OverpassError('waiting'));
  return new Promise((resolve, reject) => {
    queue.push({ query, group, resolve, reject });
    void runQueue();
  });
}

/** Cancels the in-flight request and clears the queue without adding backoff. */
export function stopAll(): void {
  if (activeAbort) {
    activeStopped = true;
    activeAbort.abort();
  }
  while (queue.length > 0) {
    queue.shift()!.reject(new OverpassError('stopped'));
  }
}
