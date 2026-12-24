import { expect, test } from '@playwright/test';
import { createPhone } from './phone';

test('when no nearby emporium exists, the distant one at 800 m appears', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.route(
    (url) => ['overpass.private.coffee', 'ovp.dresel.systems', 'overpass-api.de'].includes(url.hostname),
    async (route) => {
    const raw = route.request().postData() ?? '';
    const body = new URLSearchParams(raw).get('data') ?? raw;
    const isFarShop = body.includes('around:1000') && body.includes('supermarket');
    const isRoad = body.includes('way["highway"');
    if (isRoad) {
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ elements: [] }) });
      return;
    }
    if (isFarShop) {
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          elements: [
            {
              type: 'node',
              id: 99001,
              lat: 45.0072, // ~800 m north of 45.0
              lon: 9.0,
              tags: { shop: 'supermarket', name: 'Far Emporium 800m' },
            },
          ],
        }),
      });
      return;
    }
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        elements: [
          { type: 'node', id: 99002, lat: 45.0005, lon: 9.0, tags: { amenity: 'cafe', name: 'Near Cafe' } },
          { type: 'node', id: 99003, lat: 45.0005, lon: 9.0005, tags: { amenity: 'pharmacy', name: 'Near Pharmacy' } },
          { type: 'node', id: 99004, lat: 45.0005, lon: 8.9995, tags: { shop: 'hardware', name: 'Near Hardware' } },
        ],
      }),
    });
  });

  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('ShopFinder');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();
  await phone.page.evaluate(() => {
    localStorage.removeItem('urbanrpg.poiCache.v5');
    localStorage.removeItem('urbanrpg.poiBackoff');
    const app = (window as any).app;
    if (app) { app.poiStatus = 'idle'; app.poiCenter = null; }
  });
  await phone.sendPosition({ lat: 45.0, lon: 9.0, accuracy: 5 });

  await phone.page.waitForFunction(() => {
    const app = (window as any).app;
    return app?.pois?.some((p: any) => p.name === 'Far Emporium 800m');
  });

  const hasEmporium = await phone.page.evaluate(() =>
    (window as any).app.pois.some((p: any) => p.type === 'emporium' && p.name === 'Far Emporium 800m'),
  );
  expect(hasEmporium).toBe(true);

  phone.assertClean();
});
