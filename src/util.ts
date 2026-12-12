let rng: () => number = Math.random;

/** Replace the random source (used by tests). */
export function setRng(fn: () => number): void {
  rng = fn;
}
export function rand(): number {
  return rng();
}
export function randInt(min: number, max: number): number {
  return Math.floor(rand() * (max - min + 1)) + min;
}
export function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(rand() * arr.length)];
}
export function chance(p: number): boolean {
  return rand() < p;
}
export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}
export function uid(prefix = ''): string {
  return prefix + Date.now().toString(36) + Math.floor(rand() * 1e9).toString(36);
}
export function shuffle<T>(arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const R = 6371000;
const toRad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres. */
export function distance(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Move a point by metres north/east. */
export function offset(p: { lat: number; lon: number }, north: number, east: number): { lat: number; lon: number } {
  const lat = p.lat + (north / R) * (180 / Math.PI);
  const lon = p.lon + (east / (R * Math.cos(toRad(p.lat)))) * (180 / Math.PI);
  return { lat, lon };
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${sec.toString().padStart(2, '0')}s`;
  return `${sec}s`;
}

export function formatDistance(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`;
}
