/** Service worker registration (offline app shell + map tile cache, see sw/sw.js). */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  // Inside the Android app (Capacitor) the files are already local: no service worker needed.
  if ((window as any).Capacitor?.isNativePlatform?.()) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('Service worker not registered', e));
  });
}

/** Best guess at connectivity. `navigator.onLine` false is reliable; true only means "maybe". */
export function isOnline(): boolean {
  return navigator.onLine !== false;
}
