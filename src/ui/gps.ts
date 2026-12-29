import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';

export interface Fix {
  lat: number;
  lon: number;
  accuracy: number;
  time: number;
}

export type GpsStatus = 'off' | 'waiting' | 'ok' | 'denied' | 'unavailable' | 'insecure';

/**
 * Wraps the device location. In the Android app (Capacitor) it uses the native
 * location plugin (fused provider, own permission prompt); in the browser it
 * uses navigator.geolocation.watchPosition.
 */
const RETRY_UNAVAILABLE_MS = 30_000;
const STALE_FIX_MS = 20_000;

export class Gps {
  private watchId: number | null = null;
  private nativeId: string | null = null;
  private starting = false;
  /** False after stop(): a native start still waiting on the permission prompt must not begin watching. */
  private wanted = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private staleTimer: ReturnType<typeof setTimeout> | null = null;
  status: GpsStatus = 'off';
  last: Fix | null = null;

  constructor(
    private onFix: (f: Fix) => void,
    private onStatus: (s: GpsStatus) => void,
  ) {}

  start(): void {
    this.wanted = true;
    if (this.starting) {
      this.set('waiting');
      return;
    }
    if (this.watchId !== null || this.nativeId !== null) return;
    this.clearRetry();
    if (Capacitor.isNativePlatform()) {
      void this.startNative();
      return;
    }
    if (!window.isSecureContext) return this.set('insecure');
    if (!('geolocation' in navigator)) return this.set('unavailable');
    this.set('waiting');
    this.watchId = navigator.geolocation.watchPosition(
      (p) => this.fix(p.coords.latitude, p.coords.longitude, p.coords.accuracy, p.timestamp),
      (err) => {
        if (!this.wanted) return;
        if (err.code === err.PERMISSION_DENIED) this.set('denied');
        else this.markUnavailable();
      },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 },
    );
  }

  private async startNative(): Promise<void> {
    this.starting = true;
    this.set('waiting');
    try {
      let perm = await Geolocation.checkPermissions();
      if (!this.wanted) return;
      if (perm.location !== 'granted') perm = await Geolocation.requestPermissions({ permissions: ['location'] });
      if (!this.wanted) return;
      if (perm.location !== 'granted') return this.set('denied');
      const id = await Geolocation.watchPosition(
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000, minimumUpdateInterval: 2000, interval: 2000 },
        (p, err) => {
          if (!this.wanted) return;
          if (p) this.fix(p.coords.latitude, p.coords.longitude, p.coords.accuracy, p.timestamp);
          else if (err) {
            const msg = String(err?.message ?? err);
            if (/request to enable location/i.test(msg)) this.markUnavailable();
            else if (/permission/i.test(msg)) this.set('denied');
            else this.markUnavailable();
          }
        },
      );
      // stop() may have been called while we were waiting for the permission prompt.
      if (!this.wanted) {
        void Geolocation.clearWatch({ id });
        return;
      }
      this.nativeId = id;
    } catch {
      // Throws when system location services are switched off.
      if (this.wanted) this.markUnavailable();
    } finally {
      this.starting = false;
    }
  }

  private fix(lat: number, lon: number, accuracy: number, time: number): void {
    if (!this.wanted) return;
    this.clearRetry();
    this.resetStaleTimer();
    this.last = { lat, lon, accuracy, time: time || Date.now() };
    this.set('ok');
    this.onFix(this.last);
  }

  private resetStaleTimer(): void {
    this.clearStaleTimer();
    this.staleTimer = setTimeout(() => {
      this.staleTimer = null;
      if (!this.wanted || this.status !== 'ok') return;
      this.markUnavailable();
    }, STALE_FIX_MS);
  }

  private clearStaleTimer(): void {
    if (this.staleTimer !== null) {
      clearTimeout(this.staleTimer);
      this.staleTimer = null;
    }
  }

  private markUnavailable(): void {
    this.clearStaleTimer();
    this.set('unavailable');
    this.clearRetry();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.wanted || this.status !== 'unavailable') return;
      if (this.watchId !== null) {
        navigator.geolocation.clearWatch(this.watchId);
        this.watchId = null;
      }
      if (this.nativeId !== null) {
        void Geolocation.clearWatch({ id: this.nativeId });
        this.nativeId = null;
      }
      this.start();
    }, RETRY_UNAVAILABLE_MS);
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  stop(): void {
    this.wanted = false;
    this.clearRetry();
    this.clearStaleTimer();
    if (this.watchId !== null) navigator.geolocation.clearWatch(this.watchId);
    if (this.nativeId !== null) void Geolocation.clearWatch({ id: this.nativeId });
    this.watchId = null;
    this.nativeId = null;
    this.set('off');
  }

  private set(s: GpsStatus): void {
    this.status = s;
    this.onStatus(s);
  }
}

/** Keep the screen on while playing (where supported). */
export async function keepScreenOn(): Promise<void> {
  const nav = navigator as any;
  if (!nav.wakeLock) return;
  try {
    let lock = await nav.wakeLock.request('screen');
    document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState === 'visible' && (!lock || lock.released)) {
        try {
          lock = await nav.wakeLock.request('screen');
        } catch {
          /* ignore */
        }
      }
    });
  } catch {
    /* not allowed, ignore */
  }
}
