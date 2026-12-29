import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => true),
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  watchPosition: vi.fn(),
  clearWatch: vi.fn(async () => {}),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: mocks.isNativePlatform },
}));

vi.mock('@capacitor/geolocation', () => ({
  Geolocation: {
    checkPermissions: mocks.checkPermissions,
    requestPermissions: mocks.requestPermissions,
    watchPosition: mocks.watchPosition,
    clearWatch: mocks.clearWatch,
  },
}));

import { Gps, type Fix, type GpsStatus } from '../../src/ui/gps';

describe('Gps (DES-28)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.isNativePlatform.mockReturnValue(true);
    mocks.checkPermissions.mockReset();
    mocks.requestPermissions.mockReset();
    mocks.watchPosition.mockReset();
    mocks.clearWatch.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('passes DES-28 options including interval and minimumUpdateInterval of 2000', async () => {
    mocks.checkPermissions.mockResolvedValue({ location: 'granted' });
    mocks.watchPosition.mockResolvedValue('w1');

    const fixes: Fix[] = [];
    const statuses: GpsStatus[] = [];
    const gps = new Gps(
      (f) => fixes.push(f),
      (s) => statuses.push(s),
    );
    gps.start();
    await vi.runAllTimersAsync();

    expect(mocks.watchPosition).toHaveBeenCalledTimes(1);
    expect(mocks.watchPosition.mock.calls[0][0]).toEqual({
      enableHighAccuracy: true,
      interval: 2000,
      minimumUpdateInterval: 2000,
      maximumAge: 2000,
      timeout: 20000,
    });
  });

  it('delivers no position after stop(), even while start is awaiting permissions', async () => {
    let resolvePerm!: (v: { location: string }) => void;
    mocks.checkPermissions.mockReturnValue(
      new Promise((r) => {
        resolvePerm = r;
      }),
    );

    const fixes: Fix[] = [];
    const gps = new Gps(
      (f) => fixes.push(f),
      () => {},
    );
    gps.start();
    gps.stop();
    resolvePerm({ location: 'granted' });
    await vi.runAllTimersAsync();

    expect(mocks.watchPosition).not.toHaveBeenCalled();
    expect(fixes).toEqual([]);
    expect(gps.status).toBe('off');
  });

  it('delivers no position from an active watch callback after stop()', async () => {
    let cb!: (p: any, err?: any) => void;
    mocks.checkPermissions.mockResolvedValue({ location: 'granted' });
    mocks.watchPosition.mockImplementation(async (_opts: any, callback: any) => {
      cb = callback;
      return 'w2';
    });

    const fixes: Fix[] = [];
    const gps = new Gps(
      (f) => fixes.push(f),
      () => {},
    );
    gps.start();
    await Promise.resolve();
    await Promise.resolve();
    gps.stop();
    cb({ coords: { latitude: 45, longitude: 9, accuracy: 5 }, timestamp: 1234 });

    expect(mocks.clearWatch).toHaveBeenCalledWith({ id: 'w2' });
    expect(fixes).toEqual([]);
  });

  it('reports denied when permission is refused', async () => {
    mocks.checkPermissions.mockResolvedValue({ location: 'prompt' });
    mocks.requestPermissions.mockResolvedValue({ location: 'denied' });

    const statuses: GpsStatus[] = [];
    const gps = new Gps(
      () => {},
      (s) => statuses.push(s),
    );
    gps.start();
    await vi.runAllTimersAsync();

    expect(gps.status).toBe('denied');
    expect(statuses).toContain('denied');
  });

  it('reports unavailable on location-off or timeout and retries after 30 s', async () => {
    mocks.checkPermissions.mockResolvedValue({ location: 'granted' });
    mocks.watchPosition
      .mockRejectedValueOnce(new Error('location disabled'))
      .mockImplementationOnce(async (_opts: any, cb: any) => {
        cb(null, { message: 'timeout' });
        return 'w3';
      })
      .mockResolvedValueOnce('w4');

    const gps = new Gps(
      () => {},
      () => {},
    );
    gps.start();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(gps.status).toBe('unavailable');
    expect(mocks.watchPosition).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(29_999);
    expect(mocks.watchPosition).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.watchPosition).toHaveBeenCalledTimes(2);
    expect(gps.status).toBe('unavailable');

    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocks.watchPosition).toHaveBeenCalledTimes(3);
  });

  it('clears a native watch that finishes starting after stop()', async () => {
    let resolveWatch!: (id: string) => void;
    mocks.checkPermissions.mockResolvedValue({ location: 'granted' });
    mocks.watchPosition.mockReturnValue(
      new Promise((r) => {
        resolveWatch = r;
      }),
    );

    const gps = new Gps(
      () => {},
      () => {},
    );
    gps.start();
    await Promise.resolve();
    await Promise.resolve();
    gps.stop();
    resolveWatch('w-late');
    await Promise.resolve();
    await Promise.resolve();

    expect(mocks.clearWatch).toHaveBeenCalledWith({ id: 'w-late' });
    expect(gps.status).toBe('off');
  });

  it('delivers latitude and longitude without swapping them', async () => {
    let cb!: (p: any, err?: any) => void;
    mocks.checkPermissions.mockResolvedValue({ location: 'granted' });
    mocks.watchPosition.mockImplementation(async (_opts: any, callback: any) => {
      cb = callback;
      return 'w-coords';
    });

    const fixes: Fix[] = [];
    const gps = new Gps(
      (f) => fixes.push(f),
      () => {},
    );
    gps.start();
    await Promise.resolve();
    await Promise.resolve();
    cb({ coords: { latitude: 45.1234, longitude: 9.5678, accuracy: 8 }, timestamp: 5000 });

    expect(fixes).toEqual([{ lat: 45.1234, lon: 9.5678, accuracy: 8, time: 5000 }]);
  });

  it('reports denied when a permission error arrives during watching', async () => {
    let cb!: (p: any, err?: any) => void;
    mocks.checkPermissions.mockResolvedValue({ location: 'granted' });
    mocks.watchPosition.mockImplementation(async (_opts: any, callback: any) => {
      cb = callback;
      return 'w-perm';
    });

    const gps = new Gps(
      () => {},
      () => {},
    );
    gps.start();
    await Promise.resolve();
    await Promise.resolve();
    cb(null, { message: 'Location permission denied' });

    expect(gps.status).toBe('denied');
  });

  it('treats declined enable-location dialog as unavailable and retries after 30 s', async () => {
    let cb!: (p: any, err?: any) => void;
    mocks.checkPermissions.mockResolvedValue({ location: 'granted' });
    mocks.watchPosition
      .mockImplementationOnce(async (_opts: any, callback: any) => {
        cb = callback;
        return 'w-dlg';
      })
      .mockResolvedValueOnce('w-dlg-retry');

    const gps = new Gps(
      () => {},
      () => {},
    );
    gps.start();
    await Promise.resolve();
    await Promise.resolve();
    cb(null, { message: 'Request to enable location was denied.' });

    expect(gps.status).toBe('unavailable');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocks.watchPosition).toHaveBeenCalledTimes(2);
  });

  it('marks ok -> unavailable when location stops delivering fixes and retries after 30 s', async () => {
    let cb!: (p: any, err?: any) => void;
    mocks.checkPermissions.mockResolvedValue({ location: 'granted' });
    mocks.watchPosition
      .mockImplementationOnce(async (_opts: any, callback: any) => {
        cb = callback;
        return 'w-stale';
      })
      .mockResolvedValueOnce('w-stale-retry');

    const gps = new Gps(
      () => {},
      () => {},
    );
    gps.start();
    await Promise.resolve();
    await Promise.resolve();
    cb({ coords: { latitude: 45, longitude: 9, accuracy: 5 }, timestamp: 1000 });
    expect(gps.status).toBe('ok');

    await vi.advanceTimersByTimeAsync(19_999);
    expect(gps.status).toBe('ok');

    await vi.advanceTimersByTimeAsync(1);
    expect(gps.status).toBe('unavailable');

    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocks.watchPosition).toHaveBeenCalledTimes(2);
  });

  it('keeps the 30 s retry timer when start() is called again after a timeout', async () => {
    let cb!: (p: any, err?: any) => void;
    mocks.checkPermissions.mockResolvedValue({ location: 'granted' });
    mocks.watchPosition
      .mockImplementationOnce(async (_opts: any, callback: any) => {
        cb = callback;
        return 'w-t1';
      })
      .mockResolvedValueOnce('w-t2');

    const gps = new Gps(
      () => {},
      () => {},
    );
    gps.start();
    await Promise.resolve();
    await Promise.resolve();
    cb(null, { message: 'timeout' });
    expect(gps.status).toBe('unavailable');

    // Second start() while waiting for retry must not cancel the timer
    gps.start();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocks.watchPosition).toHaveBeenCalledTimes(2);
  });
});
