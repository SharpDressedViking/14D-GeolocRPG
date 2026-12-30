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

test('travel stop panel applies event effects once via applyEvent (R5/R-7)', async ({ context }) => {
  const phone = await createPhone(context);
  // Install before goto('/') so util.ts captures () => 0 at module load time.
  await phone.page.addInitScript(() => {
    Math.random = () => 0; // selects TRAVEL_EVENTS[0] ("The Bus Is \"Arriving\"")
  });
  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('Traveler');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();

  const before = await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.tutorial.done = true;
    app.s.tutorial.unread = null;
    app.s.coins = 100;
    app.s.player.cur.caffeine = 0;
    app.pos = { lat: 45.0, lon: 9.0, accuracy: 5 };
    const stop = { id: 'travel-test-1', type: 'travel', name: 'Test Stop', lat: 45.0, lon: 9.0 };
    app.pois = [stop];
    app.poiStatus = 'ok';
    app.inRange = new Set([stop.id]);
    app.renderHud();
    return { coins: app.s.coins, caffeine: app.s.player.cur.caffeine, level: app.s.player.level };
  });

  await phone.page.locator('#nearby .chip', { hasText: 'Test Stop' }).click();
  await expect(phone.page.locator('#sheet')).toContainText('The Bus Is "Arriving"');
  await phone.page.getByRole('button', { name: 'Give up, get a coffee' }).click();

  const after = await phone.page.evaluate(() => {
    const app = (window as any).app;
    return {
      coins: app.s.coins,
      caffeine: app.s.player.cur.caffeine,
      onCooldown: (app.s.cooldowns['travel:travel-test-1'] ?? 0) > Date.now(),
    };
  });

  // TRAVEL_EVENTS[0] choice "Give up, get a coffee": { coins: -5, caffeine: +25% }
  expect(after.coins).toBe(before.coins - 5 * before.level);
  expect(after.caffeine).toBeGreaterThan(0);
  expect(after.onCooldown).toBe(true);

  phone.assertClean();
});

test('starting a story step starts the Story search around Base and picks its place from there (R5/R-1)', async ({ context }) => {
  const phone = await createPhone(context);
  let storyRequests = 0;
  let releaseStory!: () => void;
  const storyGate = new Promise<void>((res) => {
    releaseStory = res;
  });

  await phone.page.route(
    (url) => ['overpass.private.coffee', 'ovp.dresel.systems', 'overpass-api.de'].includes(url.hostname),
    async (route) => {
      const raw = route.request().postData() ?? '';
      const body = new URLSearchParams(raw).get('data') ?? raw;
      if (body.includes('way["highway"')) {
        await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ elements: [] }) });
        return;
      }
      if (body.includes('around:1000') && body.includes('bank')) {
        storyRequests++;
        await storyGate;
        await route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({
            elements: [
              { type: 'node', id: 88001, lat: 45.004, lon: 9.0, tags: { amenity: 'bank', name: 'Base Story Bank' } },
            ],
          }),
        });
        return;
      }
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          elements: [
            { type: 'node', id: 88002, lat: 45.045, lon: 9.0, tags: { amenity: 'cafe', name: 'Player Far Cafe' } },
          ],
        }),
      });
    },
  );

  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('StorySeeker');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();

  // Set Base at (45.0, 9.0) and place player ~5 km north with nearby cafe ready.
  await phone.page.evaluate(() => {
    localStorage.removeItem('urbanrpg.poiStory.v1');
    localStorage.removeItem('urbanrpg.poiBackoff');
    const app = (window as any).app;
    app.s.tutorial.done = true;
    app.s.tutorial.unread = null;
    app.s.base = { lat: 45.0, lon: 9.0, setAt: Date.now() - 86_400_000, movedAt: 0, storage: [] };
    app.s.campaign.started = false;
    app.s.campaign.step = 0;
    app.s.campaign.place = null;
    app.pois = [{ id: 'near-cafe', type: 'tavern', name: 'Player Far Cafe', lat: 45.045, lon: 9.0 }];
    app.poiStatus = 'ok';
    app.poiCenter = { lat: 45.045, lon: 9.0 };
    app.renderHud();
  });
  await phone.sendPosition({ lat: 45.045, lon: 9.0, accuracy: 5 });

  // Start Act I step 0 from the Story panel (.chip-story in HUD)
  await phone.page.locator('.chip-story').click();
  await phone.page.locator('.story-reply').first().click();

  // While Story search is in flight, place must stay null (never picked from Vicini or generic spot)
  await expect.poll(() => storyRequests).toBeGreaterThanOrEqual(1);
  const whileWaiting = await phone.page.evaluate(() => (window as any).app.s.campaign.place);
  expect(whileWaiting).toBeNull();

  // Release Story search -> place comes from Base Story Bank
  releaseStory();
  await phone.page.waitForFunction(() => (window as any).app.s.campaign.place?.name === 'Base Story Bank');
  const assigned = await phone.page.evaluate(() => (window as any).app.s.campaign.place);
  expect(assigned.name).toBe('Base Story Bank');

  phone.assertClean();
});

test('when far shops fail, the game retries after backoff expires without reload (R5/R-2)', async ({ context }) => {
  const phone = await createPhone(context);
  let farAttempts = 0;
  let failFar = true;

  await phone.page.route(
    (url) => ['overpass.private.coffee', 'ovp.dresel.systems', 'overpass-api.de'].includes(url.hostname),
    async (route) => {
      const raw = route.request().postData() ?? '';
      const body = new URLSearchParams(raw).get('data') ?? raw;
      if (body.includes('way["highway"')) {
        await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ elements: [] }) });
        return;
      }
      if (body.includes('around:1000') && body.includes('supermarket')) {
        farAttempts++;
        if (failFar) {
          await route.fulfill({ status: 503, body: 'busy' });
          return;
        }
        await route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({
            elements: [
              { type: 'node', id: 99101, lat: 45.0072, lon: 9.0, tags: { shop: 'supermarket', name: 'Retried Emporium' } },
            ],
          }),
        });
        return;
      }
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          elements: [
            { type: 'node', id: 99102, lat: 45.0005, lon: 9.0, tags: { amenity: 'cafe', name: 'Near Cafe' } },
            { type: 'node', id: 99103, lat: 45.0005, lon: 9.0005, tags: { amenity: 'pharmacy', name: 'Near Pharmacy' } },
            { type: 'node', id: 99104, lat: 45.0005, lon: 8.9995, tags: { shop: 'hardware', name: 'Near Hardware' } },
          ],
        }),
      });
    },
  );

  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('FarRetrier');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();
  await phone.page.evaluate(() => {
    localStorage.removeItem('urbanrpg.poiCache.v5');
    localStorage.removeItem('urbanrpg.poiBackoff');
    const app = (window as any).app;
    if (app) { app.poiStatus = 'idle'; app.poiCenter = null; }
  });
  await phone.sendPosition({ lat: 45.0, lon: 9.0, accuracy: 5 });

  // Wait for initial far-shops batch to fail across mirrors (poiStatus becomes 'ok', far is false)
  await phone.page.waitForFunction(() => {
    const app = (window as any).app;
    const raw = localStorage.getItem('urbanrpg.poiCache.v5');
    return app?.poiStatus === 'ok' && raw && JSON.parse(raw).far === false;
  });
  const attemptsAfterFail = farAttempts;
  expect(attemptsAfterFail).toBeGreaterThanOrEqual(1);

  // Stop failing, expire backoff, and tick world without reloading or moving > 250 m
  failFar = false;
  await phone.page.evaluate(() => {
    localStorage.removeItem('urbanrpg.poiBackoff');
    (window as any).app.updateWorld();
  });

  await phone.page.waitForFunction(() =>
    (window as any).app?.pois?.some((p: any) => p.name === 'Retried Emporium'),
  );
  expect(farAttempts).toBeGreaterThan(attemptsAfterFail);

  phone.assertClean({ consoleErrors: true });
});
