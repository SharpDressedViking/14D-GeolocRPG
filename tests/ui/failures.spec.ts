import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { createPhone } from './phone';

const HERE = dirname(fileURLToPath(import.meta.url));
const V11_SAVE = JSON.parse(readFileSync(join(HERE, '..', 'saves', 'v11.json'), 'utf8'));

function makeSave(overrides: Record<string, unknown> = {}) {
  const s = structuredClone(V11_SAVE);
  s.tutorial = { ...(s.tutorial ?? {}), done: true, step: 99, unread: null };
  s.campaign = { ...(s.campaign ?? {}), unread: null, pendingChoice: null };
  return { ...s, ...overrides };
}

test.describe('failures level 5 (DES-70, INV-21)', () => {
  test('Overpass offline shows offline/no-places state cleanly', async ({ context }) => {
    const phone = await createPhone(context, { allow: { badNetwork: true } });
    await phone.context.addInitScript((raw) => {
      localStorage.setItem('urbanrpg.save', raw);
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    }, JSON.stringify(makeSave()));
    await phone.page.goto('/');
    await expect(phone.page.locator('#game')).toBeVisible();
    await phone.sendPosition({ lat: 45.0, lon: 9.0, accuracy: 5 });
    await expect(phone.page.locator('#banners')).toContainText(/Offline:/);
    phone.assertClean({ badNetwork: true });
  });

  test('Map tile HTTP 403 does not crash the app', async ({ context }) => {
    const phone = await createPhone(context, {
      allow: { badNetwork: true, consoleErrors: true },
      onTileRoute: (route) => route.fulfill({ status: 403, body: 'Forbidden' }),
    });
    await phone.context.addInitScript((raw) => {
      localStorage.setItem('urbanrpg.save', raw);
    }, JSON.stringify(makeSave()));
    await phone.page.goto('/');
    await expect(phone.page.locator('#game')).toBeVisible();
    await phone.sendPosition({ lat: 45.0, lon: 9.0, accuracy: 5 });
    await expect(phone.page.locator('#map')).toBeVisible();
    await expect(phone.page.locator('.leaflet-control-attribution')).toContainText(/OpenStreetMap/i);
  });

  test('GPS permission denied shows denied status on HUD', async ({ context }) => {
    const phone = await createPhone(context, { gpsPermission: 'denied' });
    await phone.context.addInitScript((raw) => {
      localStorage.setItem('urbanrpg.save', raw);
    }, JSON.stringify(makeSave()));
    await phone.page.goto('/');
    await expect(phone.page.locator('#game')).toBeVisible();
    await expect(phone.page.locator('#banners')).toContainText('GPS permission denied. Enable location, or use Debug mode.');
    phone.assertClean();
  });

  test('Backup permission denied is handled cleanly without crashing', async ({ context }) => {
    const phone = await createPhone(context, { backupPermission: 'denied' });
    await phone.context.addInitScript((raw) => {
      localStorage.setItem('urbanrpg.save', raw);
      const origPost = (window as any).androidBridge.postMessage;
      (window as any).androidBridge.postMessage = (msgRaw: any) => {
        const msg = typeof msgRaw === 'string' ? JSON.parse(msgRaw) : msgRaw;
        if (msg?.pluginId === 'BackupFile' && msg?.methodName === 'write') {
          (window as any).Capacitor.fromNative({
            callbackId: msg.callbackId,
            pluginId: msg.pluginId,
            methodName: msg.methodName,
            success: false,
            error: { message: 'WRITE_EXTERNAL_STORAGE denied', code: 'permission' },
          });
          return;
        }
        return origPost(msgRaw);
      };
    }, JSON.stringify(makeSave()));
    await phone.page.goto('/');
    await expect(phone.page.locator('#game')).toBeVisible();
    await phone.page.clock.runFor(500);
    await phone.setHidden(true);
    await phone.page.clock.runFor(500);
    const statusCalls = phone.nativeCalls.filter((c) => c.plugin === 'BackupFile' && c.method === 'status');
    expect(statusCalls.length).toBeGreaterThanOrEqual(1);
    const saved = await phone.page.evaluate(() => JSON.parse(localStorage.getItem('urbanrpg.save')!));
    expect(saved.player.name).toBe(V11_SAVE.player.name);
    phone.assertClean();
  });

  test('Storage write refused sets save warning indicator without crashing', async ({ context }) => {
    const phone = await createPhone(context);
    await phone.context.addInitScript((raw) => {
      localStorage.setItem('urbanrpg.save', raw);
      const orig = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k: string, v: string) {
        if (k === 'urbanrpg.save') throw new DOMException('QuotaExceededError', 'QuotaExceededError');
        return orig.call(this, k, v);
      };
    }, JSON.stringify(makeSave()));
    await phone.page.goto('/');
    await expect(phone.page.locator('#game')).toBeVisible();
    await expect(phone.page.locator('.banner.save-failed')).toContainText('Game not saved. Free some space on this device.');
    phone.assertClean();
  });

  test('Update with different native version proposes APK', async ({ context }) => {
    const phone = await createPhone(context);
    await phone.page.route('**/version.json', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ release: 1001, web: 'aaa111222333', native: 'nat-old', save: 11 }),
      }),
    );
    await phone.page.route('**/update.json*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ release: 1002, web: 'bbb111222333', native: 'nat-new', save: 11, sha256: 'a'.repeat(64) }),
      }),
    );
    await phone.context.addInitScript((raw) => {
      localStorage.setItem('urbanrpg.save', raw);
    }, JSON.stringify(makeSave()));
    await phone.page.goto('/');
    await expect(phone.page.locator('#game')).toBeVisible();
    await phone.page.clock.runFor(8500);
    await expect(phone.page.locator('#toast')).toContainText(/new version of the app/i);
    phone.assertClean();
  });

  test('INV-21: XSS payload in imported player name and place name is rendered as plain text', async ({ context }) => {
    const phone = await createPhone(context);
    const xssPlayer = '<img src=x onerror="window.__xss=1">';
    const xssPlace = '<img src=x onerror="window.__xss=2">';
    await phone.page.route(/overpass\.private\.coffee|ovp\.dresel\.systems|overpass-api\.de/, async (route) => {
      const data = new URLSearchParams(route.request().postData() ?? '').get('data') ?? '';
      if (data.includes('way["highway"')) {
        await route.fallback();
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          elements: [
            { type: 'node', id: 7777, lat: 45.0, lon: 9.0, tags: { amenity: 'cafe', name: xssPlace } },
          ],
        }),
      });
    });

    await phone.context.addInitScript((raw) => {
      if (!sessionStorage.getItem('__inv21_init')) {
        sessionStorage.setItem('__inv21_init', '1');
        localStorage.setItem('urbanrpg.save', raw);
      }
      (window as any).__xss = 0;
    }, JSON.stringify(makeSave({ battle: null, lastPos: { lat: 45.0, lon: 9.0 } })));

    await phone.page.goto('/');
    await expect(phone.page.locator('#game')).toBeVisible();

    // Import save containing XSS player name through the real Menu -> Import flow
    await phone.page.locator('#btn-menu').click();
    await expect(phone.page.locator('#sheet.open')).toBeVisible();
    const importDetails = phone.page.locator('#sheet details').filter({ hasText: /import|backup|restore/i }).first();
    if (await importDetails.isVisible().catch(() => false)) {
      await importDetails.locator('summary').click();
    }
    const importSave = makeSave({ battle: null, lastPos: { lat: 45.0, lon: 9.0 }, player: { ...V11_SAVE.player, name: xssPlayer } });
    const fileInput = phone.page.locator('#sheet .recovery-file');
    await fileInput.setInputFiles({
      name: 'xss-import.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(importSave)),
    });
    const confirmBtn = phone.page.locator('.recovery-confirm').getByRole('button', { name: 'Confirm replace' });
    await Promise.all([
      phone.page.waitForEvent('load'),
      confirmBtn.click(),
    ]);
    await expect(phone.page.locator('#game')).toBeVisible();
    await expect(phone.page.locator('#hud, .hud')).toContainText(xssPlayer);

    // Receive XSS place name from mock Overpass network and tap its marker
    await phone.sendPosition({ lat: 45.0, lon: 9.0, accuracy: 5 });
    const tavernMarker = phone.page.locator('.poi-marker.poi-tavern').first();
    await expect(tavernMarker).toBeVisible();
    await tavernMarker.click({ force: true });
    await expect(phone.page.locator('#sheet.open')).toContainText(xssPlace);

    const triggered = await phone.page.evaluate(() => (window as any).__xss);
    expect(triggered).toBe(0);
    const injectedImgs = await phone.page.locator('img[src="x"]').count();
    expect(injectedImgs).toBe(0);

    phone.assertClean();
  });
});
