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
});
