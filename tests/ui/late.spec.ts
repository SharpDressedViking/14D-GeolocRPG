import { expect, test, type Route } from '@playwright/test';
import { createPhone } from './phone';

const OVERPASS_PATTERN = /overpass\.private\.coffee|ovp\.dresel\.systems|overpass-api\.de/;

function decodeQuery(postData: string | null): string {
  return new URLSearchParams(postData ?? '').get('data') ?? '';
}

async function startGame(context: Parameters<typeof createPhone>[0]) {
  const phone = await createPhone(context);
  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('Elena');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.tutorial.done = true;
    app.s.tutorial.unread = null;
    app.s.tutorial.queue = [];
    app.cardOpen = false;
    document.querySelector('#sheet')?.classList.remove('open');
    document.querySelector('#sheet')?.replaceChildren();
    app.moveTo(45.4642, 9.19, { teleport: true });
  });
  return phone;
}

test('DES-48: late story response for old Base (> 50 m) is actually delivered and discarded', async ({ context }) => {
  const phone = await startGame(context);
  const held: Route[] = [];

  await phone.page.route(OVERPASS_PATTERN, async (route) => {
    const data = decodeQuery(route.request().postData());
    // Match buildStoryQuery specifically (not buildShopQuery, which also uses around:1000,)
    if (data.includes('around:1000,') && data.includes('cafe|bar|pub')) {
      held.push(route);
      return;
    }
    await route.fallback();
  });

  // Trigger first story search around old Base
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.base = { lat: 45.4642, lon: 9.19, setAt: Date.now() - 86400_000, movedAt: null, storage: [] };
    app.s.campaign.started = true;
    app.s.campaign.act = 0;
    app.s.campaign.step = 0;
    app.s.campaign.place = null;
    app.storyStatus = 'idle';
    app.ensureStoryPois();
  });
  await expect.poll(() => held.length).toBeGreaterThanOrEqual(1);

  // Move Base > 50 m away and restart story search (queued behind the single-flight request)
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.base = { lat: 45.48, lon: 9.21, setAt: Date.now() - 86400_000, movedAt: Date.now(), storage: [] };
    app.onBaseMoved();
  });

  // Deliver the OLD Base response with an old tavern (Overpass is single-flight)
  await held[0].fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      elements: [
        { type: 'node', id: 9001, lat: 45.4643, lon: 9.1901, tags: { amenity: 'pub', name: 'Old Base Tavern' } },
      ],
    }),
  });
  await expect.poll(() => held.length).toBeGreaterThanOrEqual(2);

  const afterOld = await phone.page.evaluate(() => {
    const app = (window as any).app;
    return {
      storyPois: app.storyPois.map((p: any) => p.name),
      place: app.s.campaign.place,
    };
  });
  expect(afterOld.storyPois).not.toContain('Old Base Tavern');
  expect(afterOld.place).toBeNull();

  // Deliver the NEW Base response and confirm it IS accepted
  await held[1].fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      elements: [
        { type: 'node', id: 9002, lat: 45.4801, lon: 9.2101, tags: { amenity: 'pub', name: 'New Base Tavern' } },
      ],
    }),
  });
  await expect.poll(() => phone.page.evaluate(() => (window as any).app.storyPois.map((p: any) => p.name))).toContain('New Base Tavern');
  phone.assertClean();
});

test('DES-48: late nearby places response for centre > 250 m away is discarded', async ({ context }) => {
  const phone = await startGame(context);
  let heldNearby: Route | null = null;

  await phone.page.route(OVERPASS_PATTERN, async (route) => {
    const data = decodeQuery(route.request().postData());
    if (data.includes('around:500,')) {
      heldNearby = route;
      return;
    }
    await route.fallback();
  });

  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.poiStatus = 'idle';
    app.ensurePois(true);
  });
  await expect.poll(() => heldNearby !== null).toBe(true);

  // Move > 250 m away before the response arrives
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.moveTo(45.47, 9.19, { teleport: true });
  });

  await heldNearby!.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      elements: [
        { type: 'node', id: 8001, lat: 45.4642, lon: 9.19, tags: { amenity: 'cafe', name: 'Stale Corner Cafe' } },
      ],
    }),
  });
  await phone.page.waitForTimeout(200);

  const poiNames = await phone.page.evaluate(() => (window as any).app.pois.map((p: any) => p.name));
  expect(poiNames).not.toContain('Stale Corner Cafe');
  phone.assertClean();
});

test('DES-48 & R8/R-3 & R8/R-8: double tap on real buy, rest, recruit, accept, Wave 2 buttons; rest rejected at 30 m', async ({ context }) => {
  const phone = await startGame(context);

  const res = await phone.page.evaluate(() => {
    const app = (window as any).app;
    const s = app.s;
    const tavern = {
      id: 'poi-tavern-late',
      name: 'Bar Late',
      type: 'tavern',
      kind: 'Pub',
      lat: 45.4642,
      lon: 9.19,
    };
    app.pois = [tavern];
    app.poiStatus = 'fake';
    app.moveTo(45.4642, 9.19, { teleport: true });

    // Open real tavern panel via UI
    s.coins = 1000;
    s.player.cur.dignity = 1;
    s.quests = [];
    s.companions = [];
    app.inRange = new Set([tavern.id]);
    app.openPlaceForTest?.(tavern);
    return tavern;
  });

  // Trigger real tavern panel via map's poi click callback
  await phone.page.evaluate((tavern) => {
    const app = (window as any).app;
    app.s.coins = 200;
    app.s.player.cur.dignity = 1;
    app.inRange = new Set([tavern.id]);
    app.renderPois();
    app.map.onPoiClick(tavern);
  }, res);

  await expect(phone.page.locator('#sheet')).toHaveClass(/open/);

  // 1. Move to 30 m away while tavern panel stays open, then click the rest button (R8/R-3)
  const restAt30 = await phone.page.evaluate(() => {
    const app = (window as any).app;
    const coinsBefore = app.s.coins;
    const digBefore = app.s.player.cur.dignity;
    app.moveTo(45.4642 + 0.00027, 9.19, { teleport: true }); // ~30 m north
    // Emoji is rendered as an <img> sprite, so textContent does not contain '🪙'
    const restBtn = [...document.querySelectorAll('#sheet .list-wrap button')].find((b) =>
      b.querySelector('img[alt="🪙"]') || b.textContent?.includes('🪙'),
    ) as HTMLButtonElement | undefined;
    if (!restBtn) return { found: false, coinsBefore, coinsAfter: app.s.coins, digBefore, digAfter: app.s.player.cur.dignity };
    restBtn.click();
    return { found: true, coinsBefore, coinsAfter: app.s.coins, digBefore, digAfter: app.s.player.cur.dignity };
  });
  expect(restAt30.found).toBe(true);
  expect(restAt30.coinsAfter).toBe(restAt30.coinsBefore);
  expect(restAt30.digAfter).toBe(restAt30.digBefore);

  // 2. Reopen tavern within 24 m, double-click Accept Quest and Rest (with coins for 1 rest)
  await phone.page.evaluate((tavern) => {
    const app = (window as any).app;
    app.moveTo(tavern.lat + 0.00021, tavern.lon, { teleport: true }); // ~23 m
    app.s.coins = 500;
    app.s.quests = [];
    app.map.onPoiClick(tavern);
  }, res);
  await expect(phone.page.locator('#sheet')).toHaveClass(/open/);

  const acceptDouble = await phone.page.evaluate(() => {
    const app = (window as any).app;
    const btn = [...document.querySelectorAll('#sheet button')].find((b) => b.textContent?.trim() === 'Accept') as HTMLButtonElement | undefined;
    if (!btn) return { found: false, count: 0 };
    btn.click();
    btn.click();
    return { found: true, count: app.s.quests.length };
  });
  if (acceptDouble.found) {
    expect(acceptDouble.count).toBe(1);
  }

  // 3. Double-click recruit (same button clicked twice synchronously)
  const recruitOpen = await phone.page.evaluate(() => {
    const rec = document.querySelector('#sheet .recruit') as HTMLElement | null;
    if (!rec) return false;
    rec.click();
    return true;
  });
  if (recruitOpen) {
    const recruitDouble = await phone.page.evaluate(() => {
      const app = (window as any).app;
      app.s.coins = 1000;
      const btn = [...document.querySelectorAll('#sheet button')].find((b) => b.textContent?.startsWith('Recruit')) as HTMLButtonElement | undefined;
      if (!btn) return { found: false, count: 0 };
      btn.click();
      btn.click();
      return { found: true, count: app.s.companions.length };
    });
    if (recruitDouble.found) expect(recruitDouble.count).toBe(1);
  }

  // 4. Double-click real shop buy button for unique gear / consumable (R8/R-8)
  const armorerRes = await phone.page.evaluate(() => {
    const app = (window as any).app;
    const armorer = {
      id: 'poi-armorer-late',
      name: 'Smith Late',
      type: 'armorer',
      lat: 45.4642,
      lon: 9.19,
    };
    app.pois = [...app.pois, armorer];
    app.moveTo(armorer.lat, armorer.lon, { teleport: true });
    app.s.coins = 1000;
    app.s.gear = [];
    app.map.onPoiClick(armorer);
    const btn = [...document.querySelectorAll('#sheet .shop-row button')].find((b) => !(b as HTMLButtonElement).disabled) as HTMLButtonElement | undefined;
    if (!btn) return { found: false, gear: 0, coins: app.s.coins };
    const coinsBefore = app.s.coins;
    btn.click();
    btn.click();
    return { found: true, gear: app.s.gear.length, coinsBefore, coinsAfter: app.s.coins };
  });
  expect(armorerRes.found).toBe(true);
  expect(armorerRes.gear).toBe(1);
  expect(armorerRes.coinsAfter).toBeLessThan(armorerRes.coinsBefore);
  expect(armorerRes.coinsAfter).toBeGreaterThanOrEqual(0);

  // 5. Double-click Wave 2 on a won Zone wave must NOT close the newly started Wave 2 battle (R8/R-8)
  const wave2Res = await phone.page.evaluate(() => {
    const app = (window as any).app;
    const z = {
      id: 'z-late',
      name: 'Late Zone',
      lat: 45.4642,
      lon: 9.19,
      day: '2026-06-15',
      wave: 0,
      run: true,
      cleared: false,
      lost: false,
      cooldownUntil: 0,
      theme: 'office',
    };
    document.querySelector('#sheet')?.classList.remove('open');
    document.querySelector('#sheet')?.replaceChildren();
    app.cardOpen = false;
    app.s.zones = { day: '2026-06-15', list: [z] };
    app.startZoneWave(z);
    if (!app.battle) return { found: false, active: false, wave: -1 };
    app.battle.outcome = 'win';
    app.battle.phase = 'over';
    // Advance z.wave via the real settleBattle path (just as a real win does)
    app.settleBattle(app.battle);
    app.renderCombat();
    const btn = [...document.querySelectorAll('#combat button')].find((b) => b.textContent?.includes('Wave 2')) as HTMLButtonElement | undefined;
    if (!btn) return { found: false, active: false, wave: app.battle?.zone?.wave ?? -2, html: document.querySelector('#combat')?.textContent?.slice(0, 160) };
    btn.click();
    btn.click();
    return {
      found: true,
      active: app.battle !== null,
      wave: app.battle?.zone?.wave ?? 0,
    };
  });
  expect(wave2Res.found, JSON.stringify(wave2Res)).toBe(true);
  expect(wave2Res.active).toBe(true);
  expect(wave2Res.wave).toBe(1);

  phone.assertClean();
});

test('DES-47 & R8/R-5: returning online retries story and roads immediately (and does nothing while hidden)', async ({ context }) => {
  const phone = await startGame(context);
  let storyHits = 0;
  let roadHits = 0;

  await phone.page.route(OVERPASS_PATTERN, async (route) => {
    const data = decodeQuery(route.request().postData());
    if (data.includes('way["highway"')) {
      roadHits++;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ elements: [] }) });
      return;
    }
    if (data.includes('around:1000,')) {
      storyHits++;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ elements: [] }) });
      return;
    }
    await route.fallback();
  });

  // Wait for initial game-start requests to finish before tracking offline/online behavior
  await phone.page.waitForTimeout(200);
  // Go offline while needing story + roads
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.base = { lat: 45.4642, lon: 9.19, setAt: Date.now() - 86400_000, movedAt: null, storage: [] };
    app.s.campaign.started = true;
    app.s.campaign.act = 0;
    app.s.campaign.step = 0;
    app.s.campaign.place = null;
    app.storyStatus = 'error';
    window.dispatchEvent(new Event('offline'));
  });
  await phone.page.waitForTimeout(100);
  const beforeStory = storyHits;
  const beforeRoads = roadHits;

  // Return online while hidden -> ZERO requests must start
  await phone.page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('online'));
  });
  await phone.page.waitForTimeout(200);
  expect(storyHits).toBe(beforeStory);
  expect(roadHits).toBe(beforeRoads);

  // Move to a fresh location far from cached roads while offline, then return online while visible
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    window.dispatchEvent(new Event('offline'));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    app.pos = { lat: 45.52, lon: 9.25, accuracy: 5 };
    app.s.base = { lat: 45.52, lon: 9.25, setAt: Date.now() - 86400_000, movedAt: null, storage: [] };
    app.storyStatus = 'error';
    window.dispatchEvent(new Event('online'));
  });

  await expect.poll(() => storyHits).toBeGreaterThan(beforeStory);
  await expect.poll(() => roadHits).toBeGreaterThan(beforeRoads);
  phone.assertClean();
});
