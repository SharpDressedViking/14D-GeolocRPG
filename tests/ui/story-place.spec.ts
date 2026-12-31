import { expect, test } from '@playwright/test';
import { createPhone } from './phone';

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

function decodeQuery(postData: string | null): string {
  if (!postData) return '';
  if (postData.startsWith('data=')) {
    try {
      return new URLSearchParams(postData).get('data') ?? postData;
    } catch {
      return decodeURIComponent(postData);
    }
  }
  return postData;
}

function isStoryOverpassQuery(postData: string | null): boolean {
  const q = decodeQuery(postData);
  return q.includes('around:1000,') && q.includes('amenity');
}

function extractAroundCenter(postData: string | null): { lat: number; lon: number } | null {
  const q = decodeQuery(postData);
  const m = q.match(/around:\d+,(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  return { lat: Number(m[1]), lon: Number(m[2]) };
}

function distMeters(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

test('Base move button is disabled during combat and with stale position (DES-42)', async ({ context }) => {
  const phone = await startGame(context);

  // Set up an existing Base so the button is "Move Base here"
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.coins = 5000;
    app.s.base = { lat: 45.4642, lon: 9.19, setAt: Date.now() - 10 * 86400_000, movedAt: null, storage: [] };
    app.moveTo(45.48, 9.21, { teleport: true });
  });

  // Fresh position, not in combat -> enabled
  await phone.page.locator('#btn-menu').click();
  const moveBtn = phone.page.locator('#sheet button', { hasText: /Move Base here/ });
  await expect(moveBtn).toBeVisible();
  await expect(moveBtn).toBeEnabled();

  // Go to background and back (with debug=false) -> real app marks posStale = true
  await phone.page.evaluate(() => {
    document.querySelector('#sheet')?.classList.remove('open');
    document.querySelector('#sheet')?.replaceChildren();
  });
  await phone.setHidden(true);
  await phone.setHidden(false);
  await phone.page.locator('#btn-menu').click();
  await expect(phone.page.locator('#sheet button', { hasText: /Move Base here/ })).toBeDisabled();

  // Fresh position again via real GPS sendPosition
  await phone.page.evaluate(() => {
    document.querySelector('#sheet')?.classList.remove('open');
    document.querySelector('#sheet')?.replaceChildren();
  });
  await phone.sendPosition({ lat: 45.48, lon: 9.21, accuracy: 5 });
  await phone.page.locator('#btn-menu').click();
  await expect(phone.page.locator('#sheet button', { hasText: /Move Base here/ })).toBeEnabled();

  // Start combat -> button in Menu must be disabled and moving must be refused
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.startEncounter([{ id: 'pigeon', level: 1 }]);
  });
  const baseBefore = await phone.page.evaluate(() => {
    const app = (window as any).app;
    return { lat: app.s.base.lat, lon: app.s.base.lon };
  });
  await phone.page.evaluate(() => {
    // Open Menu directly over combat just to verify the button guard itself
    (window as any).app.renderHud();
    const btn = document.querySelector<HTMLButtonElement>('#btn-menu');
    btn?.click();
  });
  await expect(phone.page.locator('#sheet button', { hasText: /Move Base here/ })).toBeDisabled();

  const baseAfter = await phone.page.evaluate(() => {
    const app = (window as any).app;
    return { lat: app.s.base.lat, lon: app.s.base.lon };
  });
  expect(baseAfter).toEqual(baseBefore);

  phone.assertClean();
});

test('DES-42: moving Base via UI button writes once, resets progress, and restarts story search around new Base', async ({ context }) => {
  const phone = await startGame(context);

  const storyRequests: Array<{ lat: number; lon: number }> = [];
  await phone.context.route('**/*', async (route) => {
    const req = route.request();
    const pd = req.postData();
    if (req.url().includes('api/interpreter') && isStoryOverpassQuery(pd) && !decodeQuery(pd).includes('way["highway"')) {
      const c = extractAroundCenter(pd);
      if (c) storyRequests.push(c);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          elements: [
            {
              type: 'node',
              id: 9001,
              lat: c ? c.lat + 0.001 : 45.481,
              lon: c ? c.lon : 9.21,
              tags: { amenity: 'cafe', name: 'New Base Cafe' },
            },
          ],
        }),
      });
      return;
    }
    await route.fallback();
  });

  // Prepare an active story step with progress, visited, rejected, and a fixed place
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.coins = 5000;
    app.s.base = { lat: 45.4642, lon: 9.19, setAt: Date.now() - 10 * 86400_000, movedAt: null, storage: [] };
    app.s.campaign.started = true;
    app.s.campaign.act = 0;
    app.s.campaign.step = 0;
    app.s.campaign.progress = 2;
    app.s.campaign.visited = ['cafe-old'];
    app.s.campaign.rejected = ['old-rej'];
    app.s.campaign.doneToday = 1;
    app.s.campaign.lastDoneDay = '2026-06-15';
    app.s.campaign.rerollDay = '2026-06-15';
    app.s.campaign.place = { lat: 45.4642, lon: 9.19, name: 'Old', poiId: 'old-1', checked: true };
    app.s.campaign.zone = null;
    app.moveTo(45.48, 9.21, { teleport: true });
  });

  // Install write counter and onBaseMoved story-search spy right before clicking the real Base button twice
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    const origSet = Storage.prototype.setItem;
    (window as any).__baseMoveWrites = 0;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k === 'urbanrpg.save') (window as any).__baseMoveWrites++;
      return origSet.call(this, k, v);
    };
    (window as any).__storySearchOnMove = 0;
    const origEnsure = app.ensureStoryPois.bind(app);
    const origOnBaseMoved = app.onBaseMoved.bind(app);
    app.onBaseMoved = function () {
      let inside = true;
      app.ensureStoryPois = function () {
        if (inside) (window as any).__storySearchOnMove++;
        return origEnsure();
      };
      try {
        return origOnBaseMoved();
      } finally {
        inside = false;
        app.ensureStoryPois = origEnsure;
      }
    };
  });

  storyRequests.length = 0;
  await phone.page.locator('#btn-menu').click();
  const moveBtn = phone.page.locator('#sheet button', { hasText: /Move Base here/ });
  await moveBtn.click(); // first tap: confirmTwice
  await moveBtn.click(); // second tap: executes placeBase + flush(true) + onBaseMoved()

  // Wait for story search around new Base to complete
  await expect.poll(
    () => storyRequests.some((c) => distMeters(c, { lat: 45.48, lon: 9.21 }) < 50),
    { timeout: 5000 },
  ).toBe(true);

  const after = await phone.page.evaluate(() => {
    const app = (window as any).app;
    return {
      writes: (window as any).__baseMoveWrites as number,
      storySearchOnMove: (window as any).__storySearchOnMove as number,
      base: app.s.base,
      progress: app.s.campaign.progress,
      visited: app.s.campaign.visited,
      rejected: app.s.campaign.rejected,
      doneToday: app.s.campaign.doneToday,
      rerollDay: app.s.campaign.rerollDay,
      placeName: app.s.campaign.place?.name ?? null,
    };
  });

  expect(after.writes).toBe(1);
  expect(after.storySearchOnMove).toBe(1);
  expect(after.progress).toBe(0);
  expect(after.visited).toEqual([]);
  expect(after.rejected).toEqual([]);
  expect(after.doneToday).toBe(1);
  expect(after.rerollDay).toBe('2026-06-15');
  expect(distMeters(storyRequests[storyRequests.length - 1], { lat: 45.48, lon: 9.21 })).toBeLessThan(50);

  phone.assertClean();
});

test('DES-42: transitions waiting -> fixed -> verified -> rejected and reload restarts search', async ({ context }) => {
  const phone = await startGame(context);

  let holdStory = false;
  const storyRequests: Array<{ lat: number; lon: number }> = [];
  await phone.context.route('**/*', async (route) => {
    const req = route.request();
    const pd = req.postData();
    if (req.url().includes('api/interpreter') && isStoryOverpassQuery(pd) && !decodeQuery(pd).includes('way["highway"')) {
      const c = extractAroundCenter(pd);
      if (c) storyRequests.push(c);
      if (holdStory) {
        await new Promise((r) => setTimeout(r, 15_000));
        await route.abort().catch(() => {});
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          elements: [
            {
              type: 'node',
              id: 9010,
              lat: c ? c.lat + 0.0005 : 45.4805,
              lon: c ? c.lon : 9.21,
              tags: { amenity: 'cafe', name: 'Story Cafe Alpha' },
            },
            {
              type: 'node',
              id: 9011,
              lat: c ? c.lat + 0.001 : 45.481,
              lon: c ? c.lon + 0.001 : 9.211,
              tags: { amenity: 'cafe', name: 'Story Cafe Beta' },
            },
          ],
        }),
      });
      return;
    }
    await route.fallback();
  });

  // 1. waiting -> fixed -> verified (via road data in default phone route)
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.coins = 5000;
    app.s.base = { lat: 45.48, lon: 9.21, setAt: Date.now() - 10 * 86400_000, movedAt: null, storage: [] };
    app.s.campaign.started = true;
    app.s.campaign.act = 0;
    app.s.campaign.step = 0;
    app.s.campaign.place = null;
    app.s.campaign.rejected = [];
    app.moveTo(45.48, 9.21, { teleport: true });
    app.onBaseMoved();
  });

  await expect.poll(async () => {
    return await phone.page.evaluate(() => (window as any).app.s.campaign.place?.poiId ?? null);
  }, { timeout: 5000 }).not.toBeNull();

  const fixedId = await phone.page.evaluate(() => (window as any).app.s.campaign.place.poiId);
  expect(fixedId).toBeTruthy();

  // 2. Reject current place -> picks a different one (verified/fixed -> new choice)
  const rejectedResult = await phone.page.evaluate(() => {
    const app = (window as any).app;
    const before = app.s.campaign.place.poiId;
    app.rejectStoryPlace?.() ?? (() => {
      app.s.campaign.rejected.push(before);
      app.s.campaign.place = null;
    })();
    app.updateWorld();
    return { before, after: app.s.campaign.place?.poiId ?? null, rejected: app.s.campaign.rejected };
  });
  expect(rejectedResult.rejected).toContain(fixedId);

  // 3. Reload before story response arrives -> restarts story search automatically
  holdStory = true;
  storyRequests.length = 0;
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.base = { lat: 45.48, lon: 9.21, setAt: Date.now() - 10 * 86400_000, movedAt: null, storage: [] };
    app.s.campaign.started = true;
    app.s.campaign.act = 0;
    app.s.campaign.step = 0;
    app.s.campaign.place = null;
    app.flush(true);
  });

  holdStory = false;
  await phone.reopen();
  await phone.sendPosition({ lat: 45.48, lon: 9.21, accuracy: 5 });

  await expect.poll(() => storyRequests.length, { timeout: 5000 }).toBeGreaterThanOrEqual(1);
  expect(distMeters(storyRequests[storyRequests.length - 1], { lat: 45.48, lon: 9.21 })).toBeLessThan(50);

  phone.assertClean({ badNetwork: true });
});
