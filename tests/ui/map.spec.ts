import { expect, test } from '@playwright/test';
import { createPhone } from './phone';

test('GameMap.pause() aborts loading tiles and resume() requests them again', async ({ context }) => {
  let tileRequests = 0;
  let releaseTiles!: () => void;
  const gate = new Promise<void>((res) => {
    releaseTiles = res;
  });
  let firstBatch = true;

  const phone = await createPhone(context, {
    onTileRoute: async (route) => {
      tileRequests++;
      if (firstBatch) {
        await gate;
      }
      await route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64'),
      });
    },
  });

  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('Mapper');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();
  await phone.sendPosition({ lat: 45.0, lon: 9.0, accuracy: 5 });

  // Wait until at least one tile request is in flight
  await expect.poll(() => tileRequests).toBeGreaterThan(0);

  // Also verify visibilitychange hidden -> visible pauses and resumes the map while tiles are loading
  const pausedByVis = await phone.page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    const hiddenTiles = document.querySelectorAll('.leaflet-tile-pane img').length;
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    const visibleTiles = document.querySelectorAll('.leaflet-tile-pane img').length;
    return { hiddenTiles, visibleTiles };
  });
  expect(pausedByVis.hiddenTiles).toBe(0);
  expect(pausedByVis.visibleTiles).toBeGreaterThan(0);

  // pause() removes the loading tile layer so requests are cancelled
  const removed = await phone.page.evaluate(() => {
    const map = (window as any).app.map;
    const before = document.querySelectorAll('.leaflet-tile-pane img').length;
    map.pause();
    const after = document.querySelectorAll('.leaflet-tile-pane img').length;
    return { before, after };
  });
  expect(removed.before).toBeGreaterThan(0);
  expect(removed.after).toBe(0);

  const countAfterPause = tileRequests;
  firstBatch = false;
  releaseTiles();

  // resume() puts the tile layer back and triggers new tile requests
  await phone.page.evaluate(() => {
    (window as any).app.map.resume();
  });
  await expect.poll(() => tileRequests).toBeGreaterThan(countAfterPause);
  await expect(phone.page.locator('.leaflet-tile-pane img').first()).toBeAttached();

  phone.assertClean({ consoleErrors: true });
});

test('OSM attribution is visible and not covered by bottom bar', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('Attrib');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();
  await phone.sendPosition({ lat: 45.0, lon: 9.0, accuracy: 5 });

  const attrib = phone.page.locator('.leaflet-control-attribution');
  const attribBox = await attrib.boundingBox();
  const barBox = await phone.page.locator('#bottom-bar').boundingBox();
  expect(attribBox).not.toBeNull();
  expect(barBox).not.toBeNull();
  // Attribution bottom must be at or above bottom-bar top
  expect(attribBox!.y + attribBox!.height).toBeLessThanOrEqual(barBox!.y + 1);
  // Attribution must not be transparent or hidden (R4/R-11)
  const opacity = await attrib.evaluate((el) => Number.parseFloat(getComputedStyle(el).opacity));
  expect(opacity).toBeGreaterThanOrEqual(0.9);

  phone.assertClean();
});

test('modal sheets do not close when tapping the backdrop outside (R4/R-11)', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('Modal');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();

  // Trigger a modal notice sheet (modal: true)
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.enqueueNotice({
      title: 'Important notice',
      lines: ['Read this before continuing.'],
      button: 'Got it',
    });
  });
  await expect(phone.page.locator('#sheet.open')).toBeVisible();
  await phone.page.locator('#sheet .sheet-backdrop').click({ force: true, position: { x: 10, y: 10 } });
  await expect(phone.page.locator('#sheet.open')).toBeVisible();

  phone.assertClean();
});

test('switching language translates saved quests (title and text) and log while keeping save data in English', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('Lingua');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();

  // Add an English log entry and a real quest using `text` (not `desc`, R4/R-11)
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.log.unshift('Defeated! You lost 5 coins and are Humiliated.');
    app.s.quests.push({
      id: 'q-test-1',
      kind: 'pestControl',
      title: 'Pest Control',
      text: 'The neighbourhood is overrun by Veteran Pigeons. Defeat 2 of them. Nobody else is going to do it.',
      enemyId: 'pigeon',
      count: 2,
      progress: 0,
      rewardCoins: 20,
      rewardXp: 30,
      done: false,
    });
    app.changed();
    app.flush(true);
  });

  // Switch language to Italian via Menu
  await phone.page.locator('#btn-menu').click();
  await phone.page.getByRole('button', { name: 'Italiano' }).click();

  // Log entry shown in Menu must now be in Italian
  await expect(phone.page.locator('.log')).toContainText('Sconfitto! Hai perso 5 monete e sei Umiliato.');

  // Underlying saved document in localStorage must remain in English
  const saved = await phone.page.evaluate(() => JSON.parse(localStorage.getItem('urbanrpg.save')!));
  expect(saved.log[0]).toBe('Defeated! You lost 5 coins and are Humiliated.');
  expect(saved.quests[0].title).toBe('Pest Control');
  expect(saved.quests[0].text).toBe('The neighbourhood is overrun by Veteran Pigeons. Defeat 2 of them. Nobody else is going to do it.');

  // Open Quests sheet and verify both translated title AND text are rendered
  await phone.page.locator('.sheet-head .icon-btn').click();
  await phone.page.locator('#btn-quests').click();
  await expect(phone.page.locator('#sheet')).toContainText('Disinfestazione');
  await expect(phone.page.locator('#sheet')).toContainText('Il quartiere è invaso da: Piccioni Veterani. Sconfiggine 2. Nessun altro lo farà.');

  phone.assertClean();
});
