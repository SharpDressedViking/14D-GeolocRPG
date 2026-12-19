/**
 * Self-update for the Android app (Capacitor). Does nothing in the browser,
 * where the service worker already picks up new versions.
 *
 * Every push to main publishes on GitHub Pages:
 *   version.json     { web, native }  web = hash of the build, native = scripts/native-hash.mjs
 *   web-bundle.zip   the whole web build
 *   update.json      version.json + sha256 of the zip (the updater refuses a zip without it)
 * The app compares that with its own ./version.json:
 *   - same native, different web → download the zip in the background (Capgo updater,
 *     same localhost origin so the save in localStorage is untouched) and switch to it
 *     at the next app start, or right away from Menu → "Restart now". Never mid-fight.
 *   - different native → the web code may need native pieces this APK lacks, so it
 *     stays on its version and offers the new APK (Android asks to confirm the install).
 */
import { Capacitor } from '@capacitor/core';
import { CapacitorUpdater } from '@capgo/capacitor-updater';

const PAGES = 'https://sharpdressedviking.github.io/14D-GeolocRPG/';
export const APK_URL = 'https://github.com/sharpdressedviking/14d-geolocrpg/releases/download/android-latest/urban-quest.apk';
const PENDING_KEY = 'urbanrpg.update.pending'; // { id, version } of a downloaded bundle not yet in use
const CHECK_EVERY_MS = 60 * 60 * 1000;
const SEEN_KEY = 'urbanrpg.update.seen'; // bundle id of the last version that showed the "updated" toast
/** One line on what the latest web update brings, shown once after the app switched to it. */
const WHATS_NEW = 'the main story begins. New characters start with a short guided tutorial (first fight, Tavern, a free companion, a quest, a shop, a practice Hostile Zone); when it ends, Act I of "Out of Order" opens: one step a day, around your Base (📜 Quests → Story). At the end, spare the boss as a unique companion or take their One of a Kind item. Your Base can now also host up to 10 companions'

interface VersionInfo { web: string; native: string; sha256?: string }
export type UpdateStatus = 'off' | 'idle' | 'checking' | 'latest' | 'downloading' | 'ready' | 'apk' | 'error';

export const update = {
  status: 'off' as UpdateStatus,
  local: null as VersionInfo | null,
  remote: null as VersionInfo | null,
  error: '',
  lastCheck: 0,
  onChange: (() => {}) as () => void,
  notify: ((_msg: string) => {}) as (msg: string) => void,
};

const isNative = () => Capacitor.isNativePlatform();

function setStatus(s: UpdateStatus): void {
  update.status = s;
  update.onChange();
}

async function getJson(url: string): Promise<VersionInfo> {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  if (typeof j?.web !== 'string' || typeof j?.native !== 'string') throw new Error('bad version.json');
  return j;
}

function readPending(): { id: string; version: string } | null {
  try {
    return JSON.parse(localStorage.getItem(PENDING_KEY) || 'null');
  } catch {
    return null;
  }
}

/**
 * Call first thing at startup. Confirms the running bundle works (otherwise the
 * updater rolls back to the previous one) and, if an update was downloaded last
 * time, switches to it now, before the game is on screen. Returns true when the
 * app is about to reload into the new version.
 */
export async function startUpdater(): Promise<boolean> {
  if (!isNative()) return false;
  update.status = 'idle';
  try {
    await CapacitorUpdater.notifyAppReady();
  } catch (e) {
    console.warn('notifyAppReady failed', e);
  }
  const pending = readPending();
  if (pending) {
    localStorage.removeItem(PENDING_KEY); // one try only: a broken bundle can't loop
    try {
      const cur = await CapacitorUpdater.current();
      if (cur.bundle.id !== pending.id) {
        const { bundles } = await CapacitorUpdater.list();
        if (bundles.some((b) => b.id === pending.id && b.status === 'success')) {
          await CapacitorUpdater.set({ id: pending.id }); // reloads the WebView
          return true;
        }
      }
    } catch (e) {
      console.warn('Could not apply downloaded update', e);
    }
  }
  return false;
}

/** After a self-update the first start shows one toast, so the player can tell it worked. */
export async function announceUpdate(): Promise<void> {
  if (!isNative()) return;
  try {
    const { bundle } = await CapacitorUpdater.current();
    if (bundle.id === 'builtin' || localStorage.getItem(SEEN_KEY) === bundle.id) return;
    localStorage.setItem(SEEN_KEY, bundle.id);
    const v = (await getJson('./version.json')).web.slice(0, 7);
    update.notify(`✨ App updated (version ${v}): ${WHATS_NEW}.`);
  } catch (e) {
    console.warn('announceUpdate failed', e);
  }
}

/** Background checks: a few seconds after start and when the app comes back after an hour. */
export function scheduleChecks(): void {
  if (!isNative()) return;
  window.setTimeout(() => void checkForUpdate(), 8000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - update.lastCheck > CHECK_EVERY_MS) void checkForUpdate();
  });
}

export async function checkForUpdate(manual = false): Promise<void> {
  if (!isNative() || update.status === 'checking' || update.status === 'downloading') return;
  if (update.status === 'ready' && !manual) return;
  update.lastCheck = Date.now();
  setStatus('checking');
  try {
    update.local ??= await getJson('./version.json');
    update.remote = await getJson(`${PAGES}update.json?t=${Date.now()}`);
  } catch (e) {
    update.error = navigator.onLine === false ? 'offline' : (e as Error).message;
    setStatus('error');
    return;
  }
  const { local, remote } = update;
  if (remote.native !== local.native) {
    if (update.status !== 'apk' || manual) update.notify('📲 A new version of the app is out. Menu → Download new app.');
    setStatus('apk');
    return;
  }
  if (remote.web === local.web) {
    setStatus('latest');
    return;
  }
  setStatus('downloading');
  try {
    const { bundles } = await CapacitorUpdater.list();
    const bundle =
      bundles.find((b) => b.version === remote.web && b.status === 'success') ??
      (await CapacitorUpdater.download({
        url: `${PAGES}web-bundle.zip?v=${remote.web}`,
        version: remote.web,
        checksum: remote.sha256 ?? '',
      }));
    localStorage.setItem(PENDING_KEY, JSON.stringify({ id: bundle.id, version: remote.web }));
    setStatus('ready');
    update.notify('⬇️ Update downloaded. It starts next time you open the app (or Menu → Restart now).');
  } catch (e) {
    update.error = (e as Error).message;
    setStatus('error');
  }
}

/** Switch to the downloaded update now (the caller saves the game first). */
export async function applyUpdateNow(): Promise<void> {
  const pending = readPending();
  if (!pending) return;
  localStorage.removeItem(PENDING_KEY);
  await CapacitorUpdater.set({ id: pending.id });
}

/** One line for the Menu. */
export function updateLabel(): string {
  const v = update.local ? ` (version ${update.local.web.slice(0, 7)})` : '';
  switch (update.status) {
    case 'checking': return 'Checking for updates…';
    case 'latest': return `Up to date${v}.`;
    case 'downloading': return 'Downloading update…';
    case 'ready': return 'Update ready. It starts next time you open the app.';
    case 'apk': return 'A new app (APK) is needed for the latest version. Android will ask you to confirm the install; your save stays.';
    case 'error': return update.error === 'offline' ? 'Offline: could not check for updates.' : `Update check failed: ${update.error}`;
    default: return `Updates are checked automatically${v}.`;
  }
}
