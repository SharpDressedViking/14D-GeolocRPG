export interface Fix {
  lat: number;
  lon: number;
  accuracy: number;
  time: number;
}

export type GpsStatus = 'off' | 'waiting' | 'ok' | 'denied' | 'unavailable' | 'insecure';

/** Wraps navigator.geolocation.watchPosition. */
export class Gps {
  private watchId: number | null = null;
  status: GpsStatus = 'off';
  last: Fix | null = null;

  constructor(
    private onFix: (f: Fix) => void,
    private onStatus: (s: GpsStatus) => void,
  ) {}

  start(): void {
    if (this.watchId !== null) return;
    if (!window.isSecureContext) return this.set('insecure');
    if (!('geolocation' in navigator)) return this.set('unavailable');
    this.set('waiting');
    this.watchId = navigator.geolocation.watchPosition(
      (p) => {
        this.last = { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, time: p.timestamp || Date.now() };
        this.set('ok');
        this.onFix(this.last);
      },
      (err) => this.set(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 },
    );
  }

  stop(): void {
    if (this.watchId !== null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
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
