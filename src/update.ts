/**
 * Self-update for the Android app (Capacitor). Does nothing in the browser,
 * where the service worker already picks up new versions.
 *
 * Every push to main publishes on GitHub Pages (DES-29, DES-53):
 *   version.json     { release, web, native, save }
 *   web-bundle.zip   the whole web build
 *   update.json      version.json + sha256 of the zip
 */
import { Capacitor } from '@capacitor/core';
import { CapacitorUpdater } from '@capgo/capacitor-updater';
import * as storage from './storage';

const PAGES = 'https://sharpdressedviking.github.io/14D-GeolocRPG/';
export const APK_URL = 'https://github.com/sharpdressedviking/14d-geolocrpg/releases/download/android-latest/urban-quest.apk';
const PENDING_KEY = 'urbanrpg.update.pending'; // { id, version } of a downloaded bundle not yet in use
const TRIED_KEY = 'urbanrpg.update.tried'; // web hash of a bundle applied once (do not re-download if it rolled back)
const SEEN_KEY = 'urbanrpg.update.seen'; // bundle id of the last version that showed the "updated" toast
/** One line on what the latest web update brings, shown once after the app switched to it. */
const WHATS_NEW = 'the main story now allows two steps a day (the story tells you why it has to wait for tomorrow)';
const SHA256_RE = /^[0-9a-f]{64}$/i;

export interface VersionInfo {
  release: number;
  web: string;
  native: string;
  save: number;
  sha256?: string;
}
export type UpdateStatus = 'off' | 'idle' | 'checking' | 'latest' | 'downloading' | 'ready' | 'apk' | 'error';

let checkAbort: AbortController | null = null;
let statusBeforeCheck: UpdateStatus = 'idle';
let appReadyNotified = false;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = globalThis.setTimeout(() => reject(new Error(`${label} timeout`)), ms);
    promise.then(
      (v) => {
        clearTimeout(id);
        resolve(v);
      },
      (e) => {
        clearTimeout(id);
        reject(e);
      },
    );
  });
}

export const update = {
  status: 'off' as UpdateStatus,
  local: null as VersionInfo | null,
  remote: null as VersionInfo | null,
  error: '',
  lastCheck: 0,
  onChange: (() => {}) as () => void,
  notify: ((_msg: string) => {}) as (msg: string) => void,
  localBuild,
  stopCheck,
};

const isNative = () => Capacitor.isNativePlatform();

function setStatus(s: UpdateStatus): void {
  update.status = s;
  update.onChange();
}

async function getJson(url: string, signal?: AbortSignal): Promise<VersionInfo> {
  const r = await fetch(url, { cache: 'no-store', signal });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  if (
    typeof j?.web !== 'string' ||
    typeof j?.native !== 'string' ||
    typeof j?.release !== 'number' ||
    typeof j?.save !== 'number'
  ) {
    throw new Error('bad version.json');
  }
  return j;
}

function readPending(): { id: string; version: string } | null {
  try {
    return JSON.parse(storage.get(PENDING_KEY) || 'null');
  } catch {
    return null;
  }
}

/** Returns the running web version string from ./version.json, or 'dev' if missing/unreadable/timeout (2 s, DES-34). */
export async function localBuild(): Promise<string> {
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = globalThis.setTimeout(() => {
        ctrl.abort();
        reject(new Error('localBuild timeout'));
      }, 2000);
    });
    const info = await Promise.race([getJson('./version.json', ctrl.signal), timeout]);
    return info.web;
  } catch {
    return 'dev';
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Interrupts an in-progress update check and restores the previous status; leaves downloads untouched. */
export function stopCheck(): void {
  if (update.status !== 'checking') return;
  checkAbort?.abort();
  checkAbort = null;
  setStatus(statusBeforeCheck);
}

/**
 * DES-34 `aggiornamento` state: if an update was downloaded last time, switch to
 * it now before reading the save. Never confirms startup (`notifyAppReady` is
 * called once after a terminal state is reached). Times out after 3 s.
 */
export async function startUpdater(): Promise<boolean> {
  if (!isNative()) return false;
  update.status = 'idle';
  const pending = readPending();
  if (pending) {
    storage.remove(PENDING_KEY); // one try only: a broken bundle can't loop
    try {
      const cur = await withTimeout(CapacitorUpdater.current(), 3000, 'current');
      if (cur.bundle.id !== pending.id) {
        const { bundles } = await withTimeout(CapacitorUpdater.list(), 3000, 'list');
        if (bundles.some((b) => b.id === pending.id && b.status === 'success')) {
          storage.set(TRIED_KEY, pending.version);
          await withTimeout(CapacitorUpdater.set({ id: pending.id }), 3000, 'set'); // reloads the WebView
          return true;
        }
      }
    } catch (e) {
      console.warn('Could not apply downloaded update', e);
    }
  }
  return false;
}

/**
 * Confirms startup to the native updater exactly once (DES-34).
 * Called when `gioco` finishes step 7, or when `creazione` / `ripristino` is visible.
 */
export function notifyAppReadyOnce(): void {
  if (!isNative() || appReadyNotified) return;
  appReadyNotified = true;
  void CapacitorUpdater.notifyAppReady().catch((e) => {
    console.warn('notifyAppReady failed', e);
  });
}

/** After a self-update the first start shows one toast, so the player can tell it worked. */
export async function announceUpdate(): Promise<void> {
  if (!isNative()) return;
  try {
    const { bundle } = await CapacitorUpdater.current();
    if (bundle.id === 'builtin' || storage.get(SEEN_KEY) === bundle.id) return;
    storage.set(SEEN_KEY, bundle.id);
    const v = (await getJson('./version.json')).web.slice(0, 7);
    update.notify(`✨ App updated (version ${v}): ${WHATS_NEW}.`);
  } catch (e) {
    console.warn('announceUpdate failed', e);
  }
}

/** Background check shortly after startup; foreground checks are driven by App.onVisibilityChange (DES-35). */
export function scheduleChecks(): void {
  if (!isNative()) return;
  window.setTimeout(() => {
    if (document.visibilityState === 'visible') void checkForUpdate();
  }, 8000);
}

export async function checkForUpdate(manual = false): Promise<void> {
  if (!isNative() || update.status === 'checking' || update.status === 'downloading') return;
  if (update.status === 'ready' && !manual) return;
  const prevStatus = update.status;
  statusBeforeCheck = prevStatus;
  const ctrl = new AbortController();
  checkAbort = ctrl;
  update.lastCheck = Date.now();
  setStatus('checking');
  try {
    update.local ??= await getJson('./version.json', ctrl.signal);
    update.remote = await getJson(`${PAGES}update.json?t=${Date.now()}`, ctrl.signal);
  } catch (e) {
    if (ctrl.signal.aborted) return;
    checkAbort = null;
    update.error = navigator.onLine === false ? 'offline' : (e as Error).message;
    setStatus('error');
    return;
  }
  if (ctrl.signal.aborted) return;
  checkAbort = null;

  const { local, remote } = update;
  // DES-29 comparison order:
  // 1. release <= local.release -> nothing
  if (remote.release <= local.release) {
    setStatus('latest');
    return;
  }
  // 2. native different -> propose APK, do not download
  if (remote.native !== local.native) {
    if (prevStatus !== 'apk' || manual) update.notify('📲 A new version of the app is out. Menu → Download new app.');
    setStatus('apk');
    return;
  }
  // 3. native equal, web equal -> nothing
  if (remote.web === local.web) {
    setStatus('latest');
    return;
  }
  // 4. native equal, web different -> skip if already tried and didn't start
  const tried = storage.get(TRIED_KEY);
  if (tried && tried === remote.web) {
    setStatus('latest');
    return;
  }
  // Reject missing or invalid sha256 before downloading
  if (typeof remote.sha256 !== 'string' || !SHA256_RE.test(remote.sha256)) {
    update.error = 'missing or invalid sha256';
    setStatus('error');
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
        checksum: remote.sha256,
      }));
    storage.set(PENDING_KEY, JSON.stringify({ id: bundle.id, version: remote.web }));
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
  const prevTried = storage.get(TRIED_KEY);
  storage.remove(PENDING_KEY);
  storage.set(TRIED_KEY, pending.version);
  try {
    await CapacitorUpdater.set({ id: pending.id });
  } catch (e) {
    storage.set(PENDING_KEY, JSON.stringify(pending));
    if (prevTried !== null) storage.set(TRIED_KEY, prevTried);
    else storage.remove(TRIED_KEY);
    update.error = (e as Error).message;
    setStatus('error');
  }
}

/** One line for the Menu. */
export function updateLabel(): string {
  const v = update.local ? ` (version ${update.local.web.slice(0, 7)})` : '';
  const tried = storage.get(TRIED_KEY);
  if (tried && update.remote && tried === update.remote.web && update.local?.web !== tried) {
    return `Waiting for the next version${v}.`;
  }
  switch (update.status) {
    case 'checking': return 'Checking for updates…';
    case 'latest': return `Up to date${v}.`;
    case 'downloading': return 'Downloading update…';
    case 'ready': return 'Update ready. It starts next time you open the app.';
    case 'apk': return 'A new app (APK) is needed for the latest version. Android will ask you to confirm the install; your save stays.';
    case 'error': return update.error === 'offline' ? 'Offline: could not check for updates.' : 'Could not check for updates. Try again later.';
    default: return `Updates are checked automatically${v}.`;
  }
}
