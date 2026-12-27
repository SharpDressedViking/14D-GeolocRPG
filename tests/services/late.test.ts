import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ask, OverpassError, resetRetry, stopAll } from '../../src/overpass';
import { ensureRoads } from '../../src/places';
import { getRoadIndex, setRoads } from '../../src/roads';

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

describe('late responses and concurrency guards (DES-48, INV-19)', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', makeMemoryStorage());
    vi.stubGlobal('navigator', { onLine: true });
    resetRetry('places');
    resetRetry('roads');
  });

  afterEach(() => {
    stopAll();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('stopAll rejects an in-flight Overpass request with reason stopped', async () => {
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    })));
    const p = ask('[out:json];node(1);out;', 'places');
    stopAll();
    await expect(p).rejects.toSatisfy((e: unknown) => e instanceof OverpassError && e.reason === 'stopped');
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
});
