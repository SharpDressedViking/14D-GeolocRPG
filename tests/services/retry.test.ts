import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ask, backoffDelay, OverpassError, resetRetry, retryIn, stopAll } from '../../src/overpass';
import { ensureRoads, resetRoadsRetry } from '../../src/places';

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

describe('retry schedule and limits (DES-47)', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', makeMemoryStorage());
    vi.stubGlobal('navigator', { onLine: true });
    resetRetry('places');
    resetRetry('roads');
    resetRoadsRetry();
  });

  afterEach(() => {
    stopAll();
    vi.unstubAllGlobals();
  });

  it('uses 1, 2, 5, 10, 15 min backoff ladder for places', () => {
    expect(backoffDelay(1)).toBe(60_000);
    expect(backoffDelay(2)).toBe(2 * 60_000);
    expect(backoffDelay(3)).toBe(5 * 60_000);
    expect(backoffDelay(4)).toBe(10 * 60_000);
    expect(backoffDelay(5)).toBe(15 * 60_000);
    expect(backoffDelay(9)).toBe(15 * 60_000);
  });

  it('rejects with offline when navigator.onLine is false without hitting fetch', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(ask('[out:json];out;', 'places')).rejects.toSatisfy(
      (e: unknown) => e instanceof OverpassError && e.reason === 'offline',
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('records 5-minute roads backoff after a real failure, and resetRoadsRetry clears it immediately', async () => {
    const fetchSpy = vi.fn(() => Promise.resolve(new Response('fail', { status: 503 })));
    vi.stubGlobal('fetch', fetchSpy);
    const now = Date.now();
    const pos = { lat: 45.3, lon: 9.3 };

    ensureRoads(pos, true, now);
    await vi.waitFor(() => expect(retryIn('roads', now)).toBeGreaterThan(0));
    const callsAfterFail = fetchSpy.mock.calls.length;

    // 1 minute later it must still wait
    ensureRoads(pos, true, now + 60_000);
    expect(fetchSpy.mock.calls.length).toBe(callsAfterFail);

    // Online return clears both Overpass backoff and places.ts roadsFailedAt
    resetRetry('roads');
    resetRoadsRetry();
    ensureRoads(pos, true, now + 60_000);
    expect(fetchSpy.mock.calls.length).toBeGreaterThan(callsAfterFail);
  });

  it('stopAll rejects cleanly without adding backoff for places or roads', async () => {
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    })));
    const p = ask('[out:json];out;', 'roads');
    stopAll();
    await expect(p).rejects.toSatisfy((e: unknown) => e instanceof OverpassError && e.reason === 'stopped');
    expect(retryIn('roads')).toBe(0);
    expect(retryIn('places')).toBe(0);
  });

  it('resets retry wait cleanly after resetRetry', () => {
    resetRetry('places');
    expect(retryIn('places')).toBe(0);
    resetRetry('roads');
    expect(retryIn('roads')).toBe(0);
  });
});
