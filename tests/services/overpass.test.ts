import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ask, ENDPOINTS, OverpassError, resetRetry, retryIn, stopAll } from '../../src/overpass';

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.get(k) ?? null;
    },
    key(i: number) {
      return [...map.keys()][i] ?? null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    setItem(k: string, v: string) {
      map.set(k, String(v));
    },
  };
}

function okResponse(json: unknown) {
  return new Response(JSON.stringify(json), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('overpass transport (DES-24, DES-25, INV-11)', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', makeMemoryStorage());
    vi.stubGlobal('navigator', { onLine: true });
    resetRetry('places');
    resetRetry('roads');
    stopAll();
  });

  afterEach(() => {
    stopAll();
    vi.unstubAllGlobals();
  });

  it('INV-11: runs three concurrent requests sequentially and never two in flight', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const seen: string[] = [];
    const resolvers: Array<() => void> = [];

    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const data = (init?.body as URLSearchParams).get('data') ?? '';
      seen.push(data);
      await new Promise<void>((resolve, reject) => {
        resolvers.push(resolve);
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
      inFlight--;
      return okResponse({ elements: [], tag: data });
    });
    vi.stubGlobal('fetch', fetchMock);

    const p1 = ask('q1', 'places');
    const p2 = ask('q2', 'roads');
    const p3 = ask('q3', 'places');

    // Only the first request is in flight right now
    expect(seen).toEqual(['q1']);
    expect(maxInFlight).toBe(1);

    resolvers.shift()!();
    await p1;
    await vi.waitFor(() => expect(seen).toEqual(['q1', 'q2']));
    expect(maxInFlight).toBe(1);

    resolvers.shift()!();
    await p2;
    await vi.waitFor(() => expect(seen).toEqual(['q1', 'q2', 'q3']));
    expect(maxInFlight).toBe(1);

    resolvers.shift()!();
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(maxInFlight).toBe(1);
    expect((r1 as any).tag).toBe('q1');
    expect((r2 as any).tag).toBe('q2');
    expect((r3 as any).tag).toBe('q3');
  });

  it('tries DES-24 servers in order starting from the last one that succeeded', async () => {
    expect(ENDPOINTS).toEqual([
      'https://overpass.private.coffee/api/interpreter',
      'https://ovp.dresel.systems/api/interpreter',
      'https://overpass-api.de/api/interpreter',
    ]);

    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url);
        if (url === ENDPOINTS[0]) return new Response('busy', { status: 429 });
        return okResponse({ ok: true });
      }),
    );

    await ask('q1', 'places');
    expect(calls).toEqual([ENDPOINTS[0], ENDPOINTS[1]]);

    calls.length = 0;
    await ask('q2', 'places');
    expect(calls).toEqual([ENDPOINTS[1]]);
  });

  it('backs off 1, 2, 5, 10, 15 min for places and 5 min for roads separately', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('down', { status: 503 })),
    );

    const expectedPlaces = [60_000, 2 * 60_000, 5 * 60_000, 10 * 60_000, 15 * 60_000, 15 * 60_000];
    for (const ms of expectedPlaces) {
      const before = Date.now();
      await expect(ask('qp', 'places')).rejects.toMatchObject({ reason: 'failed' });
      const wait = retryIn('places', before);
      expect(wait).toBeGreaterThanOrEqual(ms - 100);
      expect(wait).toBeLessThanOrEqual(ms);
      // Roads is unaffected by places backoff
      expect(retryIn('roads', before)).toBe(0);
      // Advance stored `until` to simulate backoff elapsed while keeping failure count
      const stored = JSON.parse(localStorage.getItem('urbanrpg.poiBackoff')!);
      localStorage.setItem('urbanrpg.poiBackoff', JSON.stringify({ ...stored, until: 0 }));
    }

    // Now test roads backoff independently
    const before = Date.now();
    await expect(ask('qr', 'roads')).rejects.toMatchObject({ reason: 'failed' });
    const roadsWait = retryIn('roads', before);
    expect(roadsWait).toBeGreaterThanOrEqual(5 * 60_000 - 100);
    expect(roadsWait).toBeLessThanOrEqual(5 * 60_000);
    expect(retryIn('places', before)).toBe(0);
    expect(localStorage.getItem('urbanrpg.roads.v1')).toBeNull();
  });

  it('rejects with each of the four reasons: offline, waiting, failed, stopped', async () => {
    // 1. offline
    vi.stubGlobal('navigator', { onLine: false });
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(ask('q', 'places')).rejects.toMatchObject({ reason: 'offline' });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(retryIn('places')).toBe(0);

    // 2. failed (any non-empty remark error treated as failure per DES-25)
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => okResponse({ remark: 'error: rate limit exceeded' })),
    );
    await expect(ask('q', 'places')).rejects.toBeInstanceOf(OverpassError);

    // 3. waiting without touching network
    const waitingSpy = vi.fn();
    vi.stubGlobal('fetch', waitingSpy);
    await expect(ask('q', 'places')).rejects.toMatchObject({ reason: 'waiting' });
    expect(waitingSpy).not.toHaveBeenCalled();

    // 4. stopped (does not add backoff)
    resetRetry('places');
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        });
      }),
    );
    const p1 = ask('q1', 'places');
    const p2 = ask('q2', 'places');
    stopAll();
    await expect(p1).rejects.toMatchObject({ reason: 'stopped' });
    await expect(p2).rejects.toMatchObject({ reason: 'stopped' });
    expect(retryIn('places')).toBe(0);
  });

  it('caps a saved backoff in the future at 15 minutes and expires after 15 minutes', () => {
    const now = Date.now();
    const tenDays = 10 * 24 * 60 * 60 * 1000;
    localStorage.setItem('urbanrpg.poiBackoff', JSON.stringify({ failures: 3, until: now + tenDays }));
    expect(retryIn('places', now)).toBe(15 * 60_000);
    expect(retryIn('places', now + 10 * 60_000)).toBe(5 * 60_000);
    expect(retryIn('places', now + 15 * 60_000)).toBe(0);
    expect(retryIn('places', now + 16 * 60_000)).toBe(0);
  });

  it('aborts a hung server after 20 s and tries the next server', async () => {
    vi.useFakeTimers();
    try {
      const calls: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn((url: string, init?: RequestInit) => {
          calls.push(url);
          if (url === ENDPOINTS[0]) {
            return new Promise((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
            });
          }
          return Promise.resolve(okResponse({ ok: true }));
        }),
      );

      const p = ask('q-timeout', 'places');
      expect(calls).toEqual([ENDPOINTS[0]]);
      await vi.advanceTimersByTimeAsync(19_999);
      expect(calls).toEqual([ENDPOINTS[0]]);
      await vi.advanceTimersByTimeAsync(1);
      await expect(p).resolves.toEqual({ ok: true });
      expect(calls).toEqual([ENDPOINTS[0], ENDPOINTS[1]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects a queued request with waiting after the earlier one enters backoff', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls++;
        return new Response('down', { status: 503 });
      }),
    );
    const p1 = ask('q1', 'places');
    const p2 = ask('q2', 'places');
    await expect(p1).rejects.toMatchObject({ reason: 'failed' });
    await expect(p2).rejects.toMatchObject({ reason: 'waiting' });
    expect(calls).toBe(ENDPOINTS.length);
  });

  it('rejects a queued request with offline without counting it as a failure', async () => {
    let resolveFirst!: () => void;
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls++;
        await new Promise<void>((r) => {
          resolveFirst = r;
        });
        return okResponse({ ok: true });
      }),
    );
    const p1 = ask('q1', 'places');
    const p2 = ask('q2', 'places');
    vi.stubGlobal('navigator', { onLine: false });
    resolveFirst();
    await expect(p1).resolves.toEqual({ ok: true });
    await expect(p2).rejects.toMatchObject({ reason: 'offline' });
    expect(calls).toBe(1);
    expect(retryIn('places')).toBe(0);
  });

  it('resets the failure count after a successful request', async () => {
    let fail = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => (fail ? new Response('down', { status: 503 }) : okResponse({ ok: true }))),
    );
    await expect(ask('q1', 'places')).rejects.toMatchObject({ reason: 'failed' });
    resetForNextAttempt();
    await expect(ask('q2', 'places')).rejects.toMatchObject({ reason: 'failed' });
    resetForNextAttempt();

    fail = false;
    await expect(ask('q3', 'places')).resolves.toEqual({ ok: true });

    fail = true;
    await expect(ask('q4', 'places')).rejects.toMatchObject({ reason: 'failed' });
    const wait = retryIn('places');
    expect(wait).toBeGreaterThanOrEqual(60_000 - 100);
    expect(wait).toBeLessThanOrEqual(60_000);

    function resetForNextAttempt() {
      const stored = JSON.parse(localStorage.getItem('urbanrpg.poiBackoff')!);
      localStorage.setItem('urbanrpg.poiBackoff', JSON.stringify({ ...stored, until: 0 }));
    }
  });

  it('resetRetry clears places backoff so Reload places can send a request immediately', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('down', { status: 503 })),
    );
    await expect(ask('q1', 'places')).rejects.toMatchObject({ reason: 'failed' });
    expect(retryIn('places')).toBeGreaterThan(0);
    resetRetry('places');
    expect(retryIn('places')).toBe(0);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => okResponse({ ok: true })),
    );
    await expect(ask('q2', 'places')).resolves.toEqual({ ok: true });
  });

  it('rejects HTTP 504 with reason failed and advances backoff', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"elements":[]}', {
        status: 504,
        headers: { 'content-type': 'application/json' },
      })),
    );
    await expect(ask('q504', 'places')).rejects.toMatchObject({ reason: 'failed' });
    expect(retryIn('places')).toBeGreaterThan(0);
  });

  it('treats HTML response with HTTP 200 as failed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html><body>error</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })),
    );
    await expect(ask('qhtml', 'places')).rejects.toMatchObject({ reason: 'failed' });
    expect(retryIn('places')).toBeGreaterThan(0);
  });
});
