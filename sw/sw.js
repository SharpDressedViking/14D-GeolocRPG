/* Urban Quest service worker: offline app shell + map tile cache.
 * Built by the swPlugin in vite.config.ts, which fills in __VERSION__ and __PRECACHE__.
 * Overpass (POST) is not touched here: src/pois.ts has its own cache and fallback.
 * Web-only OTA update check revision 1. */
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const SHELL = `uq-shell-${VERSION}`;
const TILES = 'uq-tiles-v1';
/** ~25-40 KB a tile: 2500 tiles is roughly 60-100 MB, plenty for a few neighbourhoods. */
const MAX_TILES = 2500;
/** Cached tiles older than this are refreshed in the background when online. */
const TILE_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;
const NAV_TIMEOUT_MS = 4000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.addAll(['./', 'manifest.webmanifest', 'favicon.png', 'logo.png', 'icon-192.png', ...PRECACHE]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('uq-shell-') && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname === 'tile.openstreetmap.org' || url.hostname.endsWith('.tile.openstreetmap.org')) {
    event.respondWith(tile(event, req));
  } else if (req.mode === 'navigate' && url.origin === self.location.origin) {
    event.respondWith(page(req));
  } else if (url.origin === self.location.origin) {
    event.respondWith(asset(req));
  }
});

/** Pages: network first (so updates arrive), cached shell when offline or very slow. */
async function page(req) {
  const cache = await caches.open(SHELL);
  try {
    const res = await withTimeout(fetch(req), NAV_TIMEOUT_MS);
    if (res.ok) cache.put('./', res.clone());
    return res;
  } catch {
    return (await cache.match('./')) || (await cache.match('index.html')) || Response.error();
  }
}

/** Hashed build files: cache first. */
async function asset(req) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

let putsSinceTrim = 0;

/** Map tiles: cache first, refresh old ones in the background, grey tile if offline and missing. */
async function tile(event, req) {
  const cache = await caches.open(TILES);
  const key = req.url;
  const hit = await cache.match(key);
  if (hit) {
    const age = Date.now() - Number(hit.headers.get('x-uq-cached') || 0);
    if (age > TILE_REFRESH_MS && self.navigator.onLine !== false) event.waitUntil(fetchTile(cache, key, req).catch(() => {}));
    return hit;
  }
  try {
    return await fetchTile(cache, key, req);
  } catch {
    return placeholderTile();
  }
}

async function fetchTile(cache, key, req) {
  let res;
  try {
    // CORS mode gives a readable response (opaque ones eat a lot of storage quota).
    res = await fetch(key, { mode: 'cors', credentials: 'omit' });
  } catch {
    res = await fetch(req);
  }
  if (res.type === 'opaque' || res.ok) {
    const stored = res.type === 'opaque' ? res.clone() : await stamp(res.clone());
    cache.put(key, stored).then(trimSoon, () => {});
  }
  return res;
}

/** Store the fetch time in a header so we know when to refresh. */
async function stamp(res) {
  const headers = new Headers(res.headers);
  headers.set('x-uq-cached', String(Date.now()));
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers });
}

function trimSoon() {
  if (++putsSinceTrim < 50) return;
  putsSinceTrim = 0;
  caches.open(TILES).then(async (cache) => {
    const keys = await cache.keys(); // insertion order: oldest first
    const extra = keys.length - MAX_TILES;
    for (let i = 0; i < extra; i++) await cache.delete(keys[i]);
  });
}

function placeholderTile() {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#2a2d38"/>' +
    '<path d="M0 0H256V256" fill="none" stroke="#353946" stroke-width="2"/></svg>';
  return new Response(svg, { headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' } });
}

function withTimeout(p, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

