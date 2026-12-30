import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, type BrowserContext, type Page, type Route } from '@playwright/test';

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
  /** Automatically call assertClean() in test.afterEach (DES-66). Default: true. */
  autoAssert?: boolean;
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

const ALLOWED_PLUGINS: Record<string, string[]> = {
  Geolocation: ['checkPermissions', 'requestPermissions', 'watchPosition', 'clearWatch', 'getCurrentPosition', 'getLocationButtonState', 'addListener', 'removeListener'],
  App: ['addListener', 'removeListener', 'removeAllListeners'],
  CapacitorUpdater: ['notifyAppReady', 'current', 'download', 'next', 'set', 'list', 'delete', 'addListener', 'removeListener'],
  BackupFile: ['status', 'requestPermission', 'write', 'addListener', 'removeListener'],
};

// Full method surfaces of the real plugins so @capacitor/core forwards even
// disallowed calls (e.g. CapacitorUpdater.reset()) through the bridge check.
const PLUGIN_HEADER_METHODS: Record<string, string[]> = {
  Geolocation: [
    'getCurrentPosition', 'watchPosition', 'clearWatch', 'checkPermissions',
    'requestPermissions', 'getLocationButtonState', 'addListener', 'removeListener', 'removeAllListeners',
  ],
  App: [
    'exitApp', 'getInfo', 'getState', 'getLaunchUrl', 'minimizeApp', 'getAppLanguage',
    'toggleBackButtonHandler', 'toggleEdgeGestureHandler', 'addListener', 'removeListener', 'removeAllListeners',
  ],
  CapacitorUpdater: [
    'notifyAppReady', 'setUpdateUrl', 'setStatsUrl', 'setChannelUrl', 'download', 'next', 'set',
    'startPreviewSession', 'listPreviews', 'setPreview', 'resetPreview', 'deletePreview',
    'checkPreviewUpdate', 'updatePreview', 'delete', 'setBundleError', 'list', 'reset', 'current',
    'reload', 'setMultiDelay', 'cancelDelay', 'triggerUpdateCheck', 'getLatest',
    'getMissingBundleFiles', 'getBundleDownloadSize', 'setChannel', 'unsetChannel', 'getChannel',
    'listChannels', 'setCustomId', 'getBuiltinVersion', 'getDeviceId', 'getPluginVersion',
    'isAutoUpdateEnabled', 'removeAllListeners', 'addListener', 'removeListener',
    'isAutoUpdateAvailable', 'getNextBundle', 'getFailedUpdate', 'setShakeMenu',
    'isShakeMenuEnabled', 'setShakeChannelSelector', 'isShakeChannelSelectorEnabled',
    'getAppId', 'setAppId', 'getAppUpdateInfo', 'openAppStore', 'performImmediateUpdate',
    'startFlexibleUpdate', 'completeFlexibleUpdate',
  ],
  BackupFile: ['status', 'requestPermission', 'write', 'addListener', 'removeListener'],
};

interface TrackedPhone {
  phone: Phone;
  allowOverride?: PhoneAllow;
}

const activePhones: TrackedPhone[] = [];

test.afterEach(() => {
  const batch = activePhones.splice(0, activePhones.length);
  const errors: string[] = [];
  for (const item of batch) {
    try {
      item.phone.assertClean(item.allowOverride);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  if (errors.length > 0) {
    throw new Error(errors.join('\n\n'));
  }
});

function buildInitScript(backupPerm: string, gpsPerm: string): string {
  return `(() => {
    const ALLOWED = ${JSON.stringify(ALLOWED_PLUGINS)};
    const HEADER_METHODS = ${JSON.stringify(PLUGIN_HEADER_METHODS)};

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
            if (methodName === 'getLocationButtonState') {
              reply(callbackId, pluginId, methodName, true, { state: 'unavailable' });
              return;
            }
          }

          if (pluginId === 'App' && ALLOWED.App.includes(methodName)) {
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

          if (pluginId === 'CapacitorUpdater' && ALLOWED.CapacitorUpdater.includes(methodName)) {
            if (methodName === 'notifyAppReady') {
              reply(callbackId, pluginId, methodName, true, { bundle: { id: 'builtin', version: 'builtin', status: 'success' } });
              return;
            }
            if (methodName === 'current') {
              reply(callbackId, pluginId, methodName, true, { bundle: { id: 'builtin', version: 'builtin', status: 'success' }, native: 'builtin' });
              return;
            }
            if (methodName === 'list') {
              reply(callbackId, pluginId, methodName, true, { bundles: [] });
              return;
            }
            reply(callbackId, pluginId, methodName, true, {});
            return;
          }

          if (pluginId === 'BackupFile' && ALLOWED.BackupFile.includes(methodName)) {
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
      { name: 'Geolocation', methods: HEADER_METHODS.Geolocation.map((name) => ({ name, rtype: name === 'watchPosition' || name === 'addListener' ? 'callback' : 'promise' })) },
      { name: 'App', methods: HEADER_METHODS.App.map((name) => ({ name, rtype: name === 'addListener' ? 'callback' : 'promise' })) },
      { name: 'CapacitorUpdater', methods: HEADER_METHODS.CapacitorUpdater.map((name) => ({ name, rtype: name === 'addListener' ? 'callback' : 'promise' })) },
      { name: 'BackupFile', methods: HEADER_METHODS.BackupFile.map((name) => ({ name, rtype: name === 'addListener' ? 'callback' : 'promise' })) },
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
      // Road queries use way["highway"...] (roads.ts); place/story queries also contain node["highway"="bus_stop"] (pois.ts).
      const isRoad = (postData ?? '').includes('way["highway"');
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
      if (!ALLOWED_PLUGINS[call.plugin]?.includes(call.method)) {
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
      // Force-kill the renderer process WITHOUT firing visibilitychange / pagehide / beforeunload (DES-66)
      const oldPage = currentPage;
      const cdp = await context.newCDPSession(oldPage);
      void cdp.send('Page.crash').catch(() => {});
      await new Promise((r) => setTimeout(r, 250));
      currentPage = await context.newPage();
      await oldPage.close({ runBeforeUnload: false }).catch(() => {});
      await bindPage(currentPage, reopenOpts?.clockIso ?? opts.clockIso);
      await currentPage.goto('/');
      return currentPage;
    },
    assertClean(allowOverride?: PhoneAllow) {
      if (allowOverride && tracked) {
        tracked.allowOverride = { ...tracked.allowOverride, ...allowOverride };
      }
      const allow = { ...defaultAllow, ...tracked?.allowOverride, ...allowOverride };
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

  let tracked: TrackedPhone | undefined;
  if (opts.autoAssert !== false) {
    tracked = { phone };
    activePhones.push(tracked);
  }

  return phone;
}
