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
export class Gps {
  private watchId: number | null = null;
  private nativeId: string | null = null;
  private starting = false;
  /** False after stop(): a native start still waiting on the permission prompt must not begin watching. */
  private wanted = false;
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
    if (Capacitor.isNativePlatform()) {
      void this.startNative();
      return;
    }
    if (!window.isSecureContext) return this.set('insecure');
    if (!('geolocation' in navigator)) return this.set('unavailable');
    this.set('waiting');
    this.watchId = navigator.geolocation.watchPosition(
      (p) => this.fix(p.coords.latitude, p.coords.longitude, p.coords.accuracy, p.timestamp),
      (err) => this.set(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 },
    );
  }

  private async startNative(): Promise<void> {
    this.starting = true;
    this.set('waiting');
    try {
      let perm = await Geolocation.checkPermissions();
      if (perm.location !== 'granted') perm = await Geolocation.requestPermissions({ permissions: ['location'] });
      if (!this.wanted) return;
      if (perm.location !== 'granted') return this.set('denied');
      this.nativeId = await Geolocation.watchPosition(
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000, minimumUpdateInterval: 1000, interval: 2000 },
        (p, err) => {
          if (p) this.fix(p.coords.latitude, p.coords.longitude, p.coords.accuracy, p.timestamp);
          else if (err) this.set(/denied|permission/i.test(String(err?.message ?? err)) ? 'denied' : 'unavailable');
        },
      );
      // stop() may have been called while we were waiting for the permission prompt.
      if (!this.wanted) {
        void Geolocation.clearWatch({ id: this.nativeId });
        this.nativeId = null;
      }
    } catch {
      // Throws when system location services are switched off.
      this.set('unavailable');
    } finally {
      this.starting = false;
    }
  }

  private fix(lat: number, lon: number, accuracy: number, time: number): void {
    this.last = { lat, lon, accuracy, time: time || Date.now() };
    this.set('ok');
    this.onFix(this.last);
  }

  stop(): void {
    this.wanted = false;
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
