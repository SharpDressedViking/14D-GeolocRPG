import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserContext, Page, Route } from '@playwright/test';

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(HERE, 'data');

const PLACES_JSON = readFileSync(join(DATA_DIR, 'places.json'), 'utf8');
const ROADS_JSON = readFileSync(join(DATA_DIR, 'roads.json'), 'utf8');
const UPDATE_JSON = readFileSync(join(DATA_DIR, 'update.json'), 'utf8');
const TILE_PNG = readFileSync(join(DATA_DIR, 'tile.png'));

const OVERPASS_HOSTS = new Set([
  'overpass.private.coffee',
  'ovp.dresel.systems',
  'overpass-api.de',
]);
const UPDATE_HOSTS = new Set([
  'sharpdressedviking.github.io',
  'github.com',
]);
const TILE_HOST = 'tile.openstreetmap.org';

/** Base simulated clock (DES-61): 15/06/2026 10:00 Europe/Rome. */
export const DEFAULT_CLOCK_ISO = '2026-06-15T10:00:00+02:00';

export interface NativeCall {
  plugin: string;
  method: string;
  args: unknown;
}

export interface ExternalRequest {
  url: string;
  host: string;
  method: string;
  postData: string | null;
}

export interface PhoneAllow {
  pageErrors?: boolean;
  consoleErrors?: boolean;
  cspViolations?: boolean;
  badNetwork?: boolean;
  badNative?: boolean;
}

export interface PhoneOptions {
  clockIso?: string | null;
  installClock?: boolean;
  onTileRoute?: (route: Route) => Promise<void> | void;
  backupPermission?: 'granted' | 'prompt' | 'denied';
  gpsPermission?: 'granted' | 'prompt' | 'denied';
  allow?: PhoneAllow;
}

export interface PhoneFix {
  lat: number;
  lon: number;
  accuracy?: number;
  time?: number;
}

export interface Phone {
  page: Page;
  context: BrowserContext;
  nativeCalls: NativeCall[];
  externalRequests: ExternalRequest[];
  pageErrors: string[];
  consoleErrors: string[];
  cspViolations: string[];
  badNetwork: string[];
  badNative: string[];
  sendPosition(fix: PhoneFix): Promise<void>;
  setHidden(hidden: boolean): Promise<void>;
  reopen(opts?: { clockIso?: string }): Promise<Page>;
  assertClean(allow?: PhoneAllow): void;
}

function buildInitScript(backupPerm: string, gpsPerm: string): string {
  return `(() => {
    const ALLOWED = {
      Geolocation: ['checkPermissions', 'requestPermissions', 'watchPosition', 'clearWatch', 'getCurrentPosition', 'addListener', 'removeListener'],
      App: ['addListener', 'removeListener', 'removeAllListeners'],
      CapacitorUpdater: ['notifyAppReady', 'getCurrentBundle', 'download', 'next', 'set', 'list', 'delete', 'addListener', 'removeListener'],
      BackupFile: ['status', 'requestPermission', 'write', 'addListener', 'removeListener'],
    };

    const calls = [];
    const badNative = [];
    const watchCallbacks = new Map();
    const listeners = new Map();
    let nextCbId = 1;
    let backupPermission = ${JSON.stringify(backupPerm)};
    let gpsPermission = ${JSON.stringify(gpsPerm)};

    function record(plugin, method, args) {
      calls.push({ plugin, method, args });
      if (!ALLOWED[plugin] || !ALLOWED[plugin].includes(method)) {
        badNative.push(plugin + '.' + method);
      }
      if (typeof window.__phoneOnNativeCall === 'function') {
        window.__phoneOnNativeCall({ plugin, method, args });
      }
    }

    function sendWatch(fix) {
      const payload = {
        timestamp: fix.time ?? Date.now(),
        coords: {
          latitude: fix.lat,
          longitude: fix.lon,
          accuracy: fix.accuracy ?? 5,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
        },
      };
      for (const cb of watchCallbacks.values()) {
        try { cb(payload, null); } catch (err) { setTimeout(() => { throw err; }, 0); }
      }
    }

    window.__phone = {
      calls,
      badNative,
      sendWatch,
      setBackupPermission(p) { backupPermission = p; },
      setGpsPermission(p) { gpsPermission = p; },
      listeners,
    };

    const nativeBridge = {
      postMessage(raw) {
        try {
          const msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
          if (!msg || typeof msg !== 'object') return;
          const { callbackId, pluginId, methodName, options } = msg;
          record(pluginId, methodName, options ?? null);

          if (pluginId === 'Geolocation') {
            if (methodName === 'addListener' || methodName === 'removeListener') {
              reply(callbackId, pluginId, methodName, true, {});
              return;
            }
            if (methodName === 'watchPosition') {
              const id = String(callbackId);
              watchCallbacks.set(id, (data, err) => {
                if (typeof cap.fromNative === 'function') {
                  cap.fromNative({ callbackId: id, pluginId, methodName, success: !err, data: data ?? undefined, error: err ?? undefined });
                }
              });
              return;
            }
            if (methodName === 'clearWatch') {
              if (options && options.id) watchCallbacks.delete(String(options.id));
              reply(callbackId, pluginId, methodName, true, {});
              return;
            }
            if (methodName === 'checkPermissions' || methodName === 'requestPermissions') {
              reply(callbackId, pluginId, methodName, true, { location: gpsPermission, coarseLocation: gpsPermission });
              return;
            }
            if (methodName === 'getCurrentPosition') {
              reply(callbackId, pluginId, methodName, false, { message: 'Position unavailable', code: 2 });
              return;
            }
          }

          if (pluginId === 'App') {
            if (methodName === 'addListener') {
              const evName = options && options.eventName;
              if (evName) {
                if (!listeners.has(evName)) listeners.set(evName, []);
                listeners.get(evName).push(String(callbackId));
              }
              return;
            }
            reply(callbackId, pluginId, methodName, true, {});
            return;
          }

          if (pluginId === 'CapacitorUpdater') {
            if (methodName === 'notifyAppReady') {
              reply(callbackId, pluginId, methodName, true, { bundle: { id: 'builtin', version: 'builtin', status: 'success' } });
              return;
            }
            if (methodName === 'getCurrentBundle') {
              reply(callbackId, pluginId, methodName, true, { id: 'builtin', version: 'builtin', status: 'success' });
              return;
            }
            if (methodName === 'list') {
              reply(callbackId, pluginId, methodName, true, { bundles: [] });
              return;
            }
            reply(callbackId, pluginId, methodName, true, {});
            return;
          }

          if (pluginId === 'BackupFile') {
            if (methodName === 'status') {
              reply(callbackId, pluginId, methodName, true, { permission: backupPermission });
              return;
            }
            if (methodName === 'requestPermission') {
              reply(callbackId, pluginId, methodName, true, { permission: backupPermission });
              return;
            }
            if (methodName === 'write') {
              const name = (options && options.name) || 'backup.json';
              reply(callbackId, pluginId, methodName, true, { name });
              return;
            }
          }

          if (!ALLOWED[pluginId] || !ALLOWED[pluginId].includes(methodName)) {
            reply(callbackId, pluginId, methodName, false, { message: 'Unexpected native call: ' + pluginId + '.' + methodName });
          } else {
            reply(callbackId, pluginId, methodName, true, {});
          }
        } catch (err) {
          console.error(err);
        }
      },
    };

    function reply(callbackId, pluginId, methodName, success, data) {
      if (callbackId === '-1' || callbackId === undefined) return;
      Promise.resolve().then(() => {
        if (typeof cap.fromNative === 'function') {
          cap.fromNative({
            callbackId: String(callbackId),
            pluginId,
            methodName,
            success,
            data: success ? data : undefined,
            error: success ? undefined : data,
          });
        }
      });
    }

    const cap = window.Capacitor || {};
    cap.PluginHeaders = cap.PluginHeaders || [
      { name: 'Geolocation', methods: ALLOWED.Geolocation.map((name) => ({ name, rtype: name === 'watchPosition' || name === 'addListener' ? 'callback' : 'promise' })) },
      { name: 'App', methods: ALLOWED.App.map((name) => ({ name, rtype: name === 'addListener' ? 'callback' : 'promise' })) },
      { name: 'CapacitorUpdater', methods: ALLOWED.CapacitorUpdater.map((name) => ({ name, rtype: name === 'addListener' ? 'callback' : 'promise' })) },
      { name: 'BackupFile', methods: ALLOWED.BackupFile.map((name) => ({ name, rtype: name === 'addListener' ? 'callback' : 'promise' })) },
    ];
    cap.getPlatform = () => 'android';
    cap.isNativePlatform = () => true;
    cap.isPluginAvailable = (name) => Object.prototype.hasOwnProperty.call(ALLOWED, name);
    const pendingCallbacks = new Map();
    cap.nativePromise = (pluginName, methodName, options) => {
      return new Promise((resolve, reject) => {
        const id = String(nextCbId++);
        pendingCallbacks.set(id, { resolve, reject, persist: false });
        nativeBridge.postMessage({ callbackId: id, pluginId: pluginName, methodName, options: options ?? {} });
      });
    };
    cap.nativeCallback = (pluginName, methodName, options, callback) => {
      const id = String(nextCbId++);
      pendingCallbacks.set(id, {
        resolve: (data) => callback && callback(data, undefined),
        reject: (err) => callback && callback(undefined, err),
        persist: true,
      });
      nativeBridge.postMessage({ callbackId: id, pluginId: pluginName, methodName, options: options ?? {} });
      return id;
    };
    cap.fromNative = (result) => {
      const entry = pendingCallbacks.get(String(result.callbackId));
      if (!entry) return;
      if (!entry.persist) pendingCallbacks.delete(String(result.callbackId));
      if (result.success) entry.resolve(result.data);
      else entry.reject(result.error);
    };
    cap.toJs = cap.fromNative;
    window.Capacitor = cap;
    window.androidBridge = nativeBridge;

    // Record CSP violations before app scripts execute.
    window.addEventListener('securitypolicyviolation', (ev) => {
      if (typeof window.__phoneOnCsp === 'function') {
        window.__phoneOnCsp(ev.violatedDirective + ' -> ' + ev.blockedURI);
      }
    });
  })();`;
}

export async function createPhone(context: BrowserContext, opts: PhoneOptions = {}): Promise<Phone> {
  const nativeCalls: NativeCall[] = [];
  const externalRequests: ExternalRequest[] = [];
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const cspViolations: string[] = [];
  const badNetwork: string[] = [];
  const badNative: string[] = [];
  const defaultAllow: PhoneAllow = opts.allow ?? {};
  const backupPerm = opts.backupPermission ?? 'granted';
  const gpsPerm = opts.gpsPermission ?? 'granted';

  await context.addInitScript(buildInitScript(backupPerm, gpsPerm));

  await context.route('**/*', async (route) => {
    const req = route.request();
    const rawUrl = req.url();
    if (rawUrl.startsWith('data:') || rawUrl.startsWith('blob:')) {
      await route.continue();
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      badNetwork.push(rawUrl);
      await route.abort();
      return;
    }
    const host = parsed.hostname;
    if (host === '127.0.0.1' || host === 'localhost') {
      await route.continue();
      return;
    }
    if (OVERPASS_HOSTS.has(host)) {
      const postData = req.postData();
      externalRequests.push({ url: rawUrl, host, method: req.method(), postData });
      const isRoad = (postData ?? '').includes('highway');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: isRoad ? ROADS_JSON : PLACES_JSON,
      });
      return;
    }
    if (UPDATE_HOSTS.has(host)) {
      const postData = req.postData();
      externalRequests.push({ url: rawUrl, host, method: req.method(), postData });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: UPDATE_JSON,
      });
      return;
    }
    if (host === TILE_HOST) {
      if (opts.onTileRoute) {
        await opts.onTileRoute(route);
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: TILE_PNG,
      });
      return;
    }
    badNetwork.push(rawUrl);
    await route.abort();
  });

  const bindPage = async (page: Page, clockIso?: string | null) => {
    if (opts.installClock !== false) {
      await page.clock.install({ time: new Date(clockIso ?? opts.clockIso ?? DEFAULT_CLOCK_ISO) });
    }
    await page.exposeFunction('__phoneOnNativeCall', (call: NativeCall) => {
      nativeCalls.push(call);
      const allowedPlugins: Record<string, string[]> = {
        Geolocation: ['checkPermissions', 'requestPermissions', 'watchPosition', 'clearWatch', 'getCurrentPosition', 'addListener', 'removeListener'],
        App: ['addListener', 'removeListener', 'removeAllListeners'],
        CapacitorUpdater: ['notifyAppReady', 'getCurrentBundle', 'download', 'next', 'set', 'list', 'delete', 'addListener', 'removeListener'],
        BackupFile: ['status', 'requestPermission', 'write', 'addListener', 'removeListener'],
      };
      if (!allowedPlugins[call.plugin]?.includes(call.method)) {
        badNative.push(`${call.plugin}.${call.method}`);
      }
    }).catch(() => {});
    await page.exposeFunction('__phoneOnCsp', (detail: string) => {
      cspViolations.push(detail);
    }).catch(() => {});
    page.on('pageerror', (err) => pageErrors.push(err.message || String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
  };

  let currentPage = await context.newPage();
  await bindPage(currentPage, opts.clockIso);

  const phone: Phone = {
    get page() {
      return currentPage;
    },
    context,
    nativeCalls,
    externalRequests,
    pageErrors,
    consoleErrors,
    cspViolations,
    badNetwork,
    badNative,
    async sendPosition(fix: PhoneFix) {
      await currentPage.evaluate((f) => {
        (window as any).__phone?.sendWatch(f);
      }, fix);
    },
    async setHidden(hidden: boolean) {
      await currentPage.evaluate((h) => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          get: () => (h ? 'hidden' : 'visible'),
        });
        document.dispatchEvent(new Event('visibilitychange'));
      }, hidden);
    },
    async reopen(reopenOpts?: { clockIso?: string }) {
      // Close WITHOUT firing visibilitychange / pagehide / beforeunload (DES-66)
      await currentPage.close({ runBeforeUnload: false });
      currentPage = await context.newPage();
      await bindPage(currentPage, reopenOpts?.clockIso ?? opts.clockIso);
      await currentPage.goto('/');
      return currentPage;
    },
    assertClean(allowOverride?: PhoneAllow) {
      const allow = { ...defaultAllow, ...allowOverride };
      const problems: string[] = [];
      if (!allow.pageErrors && pageErrors.length) problems.push(`pageErrors: ${pageErrors.join('; ')}`);
      if (!allow.consoleErrors && consoleErrors.length) problems.push(`consoleErrors: ${consoleErrors.join('; ')}`);
      if (!allow.cspViolations && cspViolations.length) problems.push(`cspViolations: ${cspViolations.join('; ')}`);
      if (!allow.badNetwork && badNetwork.length) problems.push(`badNetwork: ${badNetwork.join('; ')}`);
      if (!allow.badNative && badNative.length) problems.push(`badNative: ${badNative.join('; ')}`);
      if (problems.length) {
        throw new Error(`Simulated phone caught errors:\n- ${problems.join('\n- ')}`);
      }
    },
  };

  return phone;
}
