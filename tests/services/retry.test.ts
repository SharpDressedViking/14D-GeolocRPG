import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ask, backoffDelay, OverpassError, resetRetry, retryIn, stopAll } from '../../src/overpass';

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

  it('resets retry wait cleanly after resetRetry', () => {
    resetRetry('places');
    expect(retryIn('places')).toBe(0);
    resetRetry('roads');
    expect(retryIn('roads')).toBe(0);
  });
});
