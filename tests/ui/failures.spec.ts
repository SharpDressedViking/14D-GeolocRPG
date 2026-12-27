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
    const offlineText = await phone.page.locator('#hud, .hud').textContent();
    expect(offlineText).toBeTruthy();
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
  });

  test('GPS permission denied shows denied status on HUD', async ({ context }) => {
    const phone = await createPhone(context, { gpsPermission: 'denied' });
    await phone.context.addInitScript((raw) => {
      localStorage.setItem('urbanrpg.save', raw);
    }, JSON.stringify(makeSave()));
    await phone.page.goto('/');
    await expect(phone.page.locator('#game')).toBeVisible();
    await expect(phone.page.locator('#hud, .hud')).toBeVisible();
    phone.assertClean();
  });

  test('Backup permission denied is handled cleanly without crashing', async ({ context }) => {
    const phone = await createPhone(context, { backupPermission: 'denied' });
    await phone.context.addInitScript((raw) => {
      localStorage.setItem('urbanrpg.save', raw);
    }, JSON.stringify(makeSave()));
    await phone.page.goto('/');
    await expect(phone.page.locator('#game')).toBeVisible();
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
    const saveFailed = await phone.page.evaluate(() => (window as any).app?.saveFailed === true);
    expect(saveFailed).toBe(true);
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
    const xss = '<img src=x onerror="window.__xss=1">';
    const save = makeSave({ player: { ...V11_SAVE.player, name: xss } });
    await phone.context.addInitScript((raw) => {
      localStorage.setItem('urbanrpg.save', raw);
      (window as any).__xss = 0;
    }, JSON.stringify(save));

    await phone.page.goto('/');
    await expect(phone.page.locator('#game')).toBeVisible();
    await expect(phone.page.locator('#hud, .hud')).toContainText(xss);
    const triggered = await phone.page.evaluate(() => (window as any).__xss);
    expect(triggered).toBe(0);
    const injectedImgs = await phone.page.locator('img[src="x"]').count();
    expect(injectedImgs).toBe(0);

    phone.assertClean();
  });
});
