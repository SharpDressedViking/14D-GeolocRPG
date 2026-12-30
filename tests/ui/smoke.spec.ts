import { expect, test } from '@playwright/test';
import { createPhone } from './phone';

test('dist opens as Android app, creates character, receives GPS fix, and shows OSM attribution', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.goto('/');

  // Confirm Capacitor recognizes the simulated Android bridge
  const isNative = await phone.page.evaluate(() => (window as any).Capacitor?.isNativePlatform?.());
  expect(isNative).toBe(true);

  // Create a character
  await phone.page.locator('.name-input').fill('Tester');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();

  // Wait for game UI and send a GPS position near our fixture (45.0, 9.0)
  await expect(phone.page.locator('#game')).toBeVisible();
  await phone.sendPosition({ lat: 45.0, lon: 9.0, accuracy: 5 });

  // Verify the position actually arrived in the game
  await expect.poll(() => phone.page.evaluate(() => (window as any).app?.pos)).toMatchObject({ lat: 45.0, lon: 9.0 });

  // Verify HUD reflects the created hero and map shows OSM attribution
  await expect(phone.page.locator('#hud')).toContainText('Tester');
  const attribution = phone.page.locator('.leaflet-control-attribution');
  await expect(attribution).toBeVisible();
  await expect(attribution).toContainText('OpenStreetMap');

  // Verify CapacitorUpdater.notifyAppReady was called via native bridge and no errors occurred
  expect(phone.nativeCalls.some((c) => c.plugin === 'CapacitorUpdater' && c.method === 'notifyAppReady')).toBe(true);
  expect(phone.nativeCalls.some((c) => c.plugin === 'Geolocation' && c.method === 'watchPosition')).toBe(true);

  phone.assertClean();
});

test('stat effects on the class card are fully in Italian', async ({ context }) => {
  await context.addInitScript(() => localStorage.setItem('urbanrpg.lang', 'it'));
  const phone = await createPhone(context);
  await phone.page.goto('/');
  await phone.page.locator('.class-tile').first().click();
  const effects = phone.page.locator('.stat-effects');
  await expect(effects).toHaveCount(6);
  await expect(effects.filter({ hasText: 'Pazienza massima per punto' })).toHaveCount(1);
  expect((await effects.allTextContents()).filter((x) => x.includes('per point'))).toEqual([]);
});
