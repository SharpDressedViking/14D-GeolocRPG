import { expect, test, type Route } from '@playwright/test';
import { createPhone } from './phone';

const OVERPASS_PATTERN = /overpass\.private\.coffee|ovp\.dresel\.systems|overpass-api\.de/;

function decodeQuery(postData: string | null): string {
  return new URLSearchParams(postData ?? '').get('data') ?? '';
}

async function startGame(context: Parameters<typeof createPhone>[0], debug = true) {
  const phone = await createPhone(context);
  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('Elena');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();
  await phone.page.evaluate((useDebug) => {
    const app = (window as any).app;
    app.s.tutorial.done = true;
    app.s.tutorial.unread = null;
    app.s.tutorial.queue = [];
    app.cardOpen = false;
    document.querySelector('#sheet')?.classList.remove('open');
    document.querySelector('#sheet')?.replaceChildren();
    app.s.settings.debug = useDebug;
    if (useDebug) app.moveTo(45.4642, 9.19, { teleport: true });
    else app.applyMode();
  }, debug);
  return phone;
}

test('DES-35: exact step order in both directions, walk-away reset, and duplicate state event is a no-op', async ({ context }) => {
  const phone = await startGame(context, false);

  const res = await phone.page.evaluate(() => {
    const app = (window as any).app;
    const calls: string[] = [];

    const origStopLoops = app.stopLoops.bind(app);
    app.stopLoops = () => { calls.push('stopLoops'); origStopLoops(); };
    const origFlush = app.flush.bind(app);
    app.flush = (now?: boolean, ext?: boolean) => { calls.push(ext ? 'flush+ext' : 'flush'); origFlush(now, ext); };
    const origGpsStop = app.gps.stop.bind(app.gps);
    app.gps.stop = () => { calls.push('gps.stop'); origGpsStop(); };
    const origMapPause = app.map.pause.bind(app.map);
    app.map.pause = () => { calls.push('map.pause'); origMapPause(); };
    const origGpsStart = app.gps.start.bind(app.gps);
    app.gps.start = () => { calls.push('gps.start'); origGpsStart(); };
    const origMapResume = app.map.resume.bind(app.map);
    app.map.resume = () => { calls.push('map.resume'); origMapResume(); };
    const origStartLoops = app.startLoops.bind(app);
    app.startLoops = () => { calls.push('startLoops'); origStartLoops(); };

    app.farSince = Date.now() - 5000;
    app.warnedFar = true;

    // Duplicate 'visible' event must be a no-op
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    const afterDupVisible = app.farSince !== null && calls.length === 0;

    // Transition: visible -> hidden
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    const hiddenCalls = [...calls];
    const loopsStopped = app.timerId === undefined && app.flushId === undefined;
    const walkAwayReset = app.farSince === null && app.warnedFar === false;

    // Duplicate 'hidden' event must be a no-op
    calls.length = 0;
    document.dispatchEvent(new Event('visibilitychange'));
    const afterDupHidden = calls.length === 0;

    // Transition: hidden -> visible
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    const visibleCalls = [...calls];
    const loopsRestarted = app.timerId !== undefined && app.flushId !== undefined;

    return { afterDupVisible, afterDupHidden, hiddenCalls, visibleCalls, loopsStopped, walkAwayReset, loopsRestarted };
  });

  expect(res.afterDupVisible).toBe(true);
  expect(res.afterDupHidden).toBe(true);
  expect(res.loopsStopped).toBe(true);
  expect(res.walkAwayReset).toBe(true);
  expect(res.loopsRestarted).toBe(true);

  // DES-35 -> hidden: stopLoops -> flush+ext -> gps.stop -> map.pause
  const iStop = res.hiddenCalls.indexOf('stopLoops');
  const iFlush = res.hiddenCalls.indexOf('flush+ext');
  const iGpsStop = res.hiddenCalls.indexOf('gps.stop');
  const iPause = res.hiddenCalls.indexOf('map.pause');
  expect(iStop).toBeGreaterThanOrEqual(0);
  expect(iFlush).toBeGreaterThan(iStop);
  expect(iGpsStop).toBeGreaterThan(iFlush);
  expect(iPause).toBeGreaterThan(iGpsStop);

  // DES-35 -> visible: gps.start -> map.resume -> startLoops
  const iGpsStart = res.visibleCalls.indexOf('gps.start');
  const iResume = res.visibleCalls.indexOf('map.resume');
  const iStartLoops = res.visibleCalls.indexOf('startLoops');
  expect(iGpsStart).toBeGreaterThanOrEqual(0);
  expect(iResume).toBeGreaterThan(iGpsStart);
  expect(iStartLoops).toBeGreaterThan(iResume);
  phone.assertClean();
});

test('DES-69 row 1 & INV-15: hidden during game for 10 min stops GPS within 5 s, sends no requests, and spawns stay put', async ({ context }) => {
  const phone = await startGame(context, false);
  let requestsWhileHidden = 0;

  await phone.page.route(OVERPASS_PATTERN, async (route) => {
    requestsWhileHidden++;
    await route.fallback();
  });

  const before = await phone.page.evaluate(() => {
    const app = (window as any).app;
    if (!app.s.spawns.length) {
      app.s.spawns = [{
        id: 'sp-bg-1',
        lat: 45.4645,
        lon: 9.1905,
        homeLat: 45.4645,
        homeLon: 9.1905,
        level: 1,
        enemies: [{ id: 'pigeon', level: 1 }],
        expires: Date.now() + 3600_000,
      }];
    }
    return app.s.spawns.map((s: any) => ({ id: s.id, lat: s.lat, lon: s.lon }));
  });

  const clearsBefore = phone.nativeCalls.filter((c) => c.plugin === 'Geolocation' && c.method === 'clearWatch').length;
  requestsWhileHidden = 0;

  await phone.page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });

  // Within 5 s clearWatch must be called
  await expect.poll(() =>
    phone.nativeCalls.filter((c) => c.plugin === 'Geolocation' && c.method === 'clearWatch').length,
    { timeout: 5000 },
  ).toBeGreaterThan(clearsBefore);

  // Advance 10 minutes while hidden
  await phone.page.clock.fastForward(10 * 60_000);

  expect(requestsWhileHidden).toBe(0);
  const after = await phone.page.evaluate(() =>
    (window as any).app.s.spawns.map((s: any) => ({ id: s.id, lat: s.lat, lon: s.lon })),
  );
  expect(after).toEqual(before);
  phone.assertClean();
});

test('DES-69 row 2 & R8/R-5: hidden aborts in-flight places & roads requests; returning retries both once immediately', async ({ context }) => {
  const phone = await startGame(context, true);
  let placesCalls = 0;
  let roadsCalls = 0;
  const held: Route[] = [];

  await phone.page.route(OVERPASS_PATTERN, async (route) => {
    const data = decodeQuery(route.request().postData());
    if (data.includes('around:500,')) {
      placesCalls++;
      if (placesCalls === 1) {
        held.push(route);
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ elements: [] }) });
      return;
    }
    if (data.includes('way["highway"')) {
      roadsCalls++;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ elements: [] }) });
      return;
    }
    await route.fallback();
  });

  // Wait for any initial startGame roads query to finish before starting the test's in-flight places request
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    localStorage.removeItem('urbanrpg.poiCache.v5');
    localStorage.removeItem('urbanrpg.roads.v1');
    app.poiStatus = 'idle';
    app.pos = { lat: 45.55, lon: 9.3, accuracy: 5 };
    app.ensurePois(true);
  });
  await expect.poll(() => placesCalls).toBe(1);
  const roadsBeforeHide = roadsCalls;
  // Queue a roads request at the same new location (Overpass is single-flight so it waits behind places)
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.moveTo(45.55, 9.3, { teleport: true });
  });
  await phone.page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await phone.page.clock.fastForward(1000);

  // Return to visible -> both places and roads retry immediately (no 5-min wait on roads!)
  await phone.page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => placesCalls).toBe(2);
  await expect.poll(() => roadsCalls).toBeGreaterThan(roadsBeforeHide);

  // Clean up any held routes so browser shutdown is clean
  for (const r of held) await r.abort().catch(() => {});
  phone.assertClean();
});

test('DES-69 row 3: hidden in auto phase pauses auto steps; returning resumes after 750 ms', async ({ context }) => {
  const phone = await startGame(context, true);

  const setup = await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.startEncounter([{ id: 'pigeon', level: 1 }, { id: 'pigeon', level: 1 }]);
    if (app.battle.phase === 'input') {
      // Real Action shape uses `type`, not `kind` (R8/R-12).
      app.combatAction({ type: 'attack', target: app.battle.enemies[0].key });
    }
    return {
      phase: app.battle?.phase ?? null,
      outcome: app.battle?.outcome ?? null,
      turnBefore: app.battle?.turnNo ?? -1,
    };
  });
  expect(setup.phase).toBe('auto');
  expect(setup.outcome).toBeNull();

  // Hide page and advance 1500 ms -> NO auto step must run
  await phone.page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const timerCleared = await phone.page.evaluate(() => (window as any).app.autoTimer === undefined);
  expect(timerCleared).toBe(true);
  await phone.page.clock.fastForward(1500);
  const turnWhileHidden = await phone.page.evaluate(() => (window as any).app.battle?.turnNo ?? -1);
  expect(turnWhileHidden).toBe(setup.turnBefore);

  // Return to visible -> auto step must NOT fire before 750 ms, and MUST fire after 750 ms
  await phone.page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await phone.page.clock.fastForward(600);
  const turnAt600 = await phone.page.evaluate(() => (window as any).app.battle?.turnNo ?? -1);
  expect(turnAt600).toBe(setup.turnBefore);

  await phone.page.clock.fastForward(300);
  const turnAt900 = await phone.page.evaluate(() => (window as any).app.battle?.turnNo ?? -1);
  expect(turnAt900).toBeGreaterThan(setup.turnBefore);
  phone.assertClean();
});

test('DES-69 row 4: update download already in progress completes while hidden', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.route('**/version.json*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ release: 1, web: '0000000', native: '1.0.0', save: 11 }),
    });
  });
  await phone.page.route('**/update.json*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        release: 99,
        web: 'abcdef1234567890',
        native: '1.0.0',
        save: 11,
        sha256: 'a'.repeat(64),
      }),
    });
  });

  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('Elena');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();

  await phone.page.evaluate(() => {
    const cap = (window as any).Capacitor;
    const origPromise = cap.nativePromise.bind(cap);
    (window as any).__dlStarted = false;
    cap.nativePromise = (plugin: string, method: string, opts: any) => {
      if (plugin === 'CapacitorUpdater' && method === 'download') {
        (window as any).__dlStarted = true;
        return new Promise((resolve) => {
          (window as any).__resolveDl = () => resolve({ id: 'bundle-99', version: 'abcdef1234567890', status: 'success' });
        });
      }
      return origPromise(plugin, method, opts);
    };
  });

  await phone.page.locator('#btn-menu').click();
  await phone.page.getByRole('button', { name: '🔍 Check now' }).click();
  await expect.poll(() => phone.page.evaluate(() => (window as any).__dlStarted)).toBe(true);

  // Hide page while download is in progress
  await phone.page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(phone.page.locator('#sheet')).toContainText('Downloading update…');

  // Complete download while page is STILL hidden
  await phone.page.evaluate(() => {
    (window as any).__resolveDl();
  });

  await expect.poll(() => phone.page.evaluate(() => localStorage.getItem('urbanrpg.update.pending'))).toContain('bundle-99');
  await expect(phone.page.locator('#sheet')).toContainText('Update ready');
  phone.assertClean();
});

test('DES-69 row 5: returning to foreground calls watchPosition with interval 2000 and first fix counts 0 m', async ({ context }) => {
  const phone = await startGame(context, false);

  await phone.sendPosition({ lat: 45.4642, lon: 9.19, accuracy: 5 });
  const watchesBefore = phone.nativeCalls.filter((c) => c.plugin === 'Geolocation' && c.method === 'watchPosition').length;
  const distBefore = await phone.page.evaluate(() => (window as any).app.s.walk.today);

  await phone.page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });

  await expect.poll(() =>
    phone.nativeCalls.filter((c) => c.plugin === 'Geolocation' && c.method === 'watchPosition').length,
  ).toBeGreaterThan(watchesBefore);

  const lastWatch = [...phone.nativeCalls].reverse().find((c) => c.plugin === 'Geolocation' && c.method === 'watchPosition');
  expect(lastWatch?.args?.interval).toBe(2000);
  expect(lastWatch?.args?.minimumUpdateInterval).toBe(2000);

  // First fix after returning is a normal walking step (~40 m north, 15 s later): must count 0 m (DES-35, DES-69).
  await phone.page.clock.fastForward(15_000);
  await phone.sendPosition({ lat: 45.4642 + 0.00036, lon: 9.19, accuracy: 5 });
  const distAfter = await phone.page.evaluate(() => (window as any).app.s.walk.today);
  expect(distAfter).toBe(distBefore);
  phone.assertClean();
});

test('R8/R-5: booting while document.visibilityState is hidden does NOT start GPS', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.addInitScript(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  });
  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('Elena');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();

  await phone.page.clock.fastForward(1000);
  const watchCalls = phone.nativeCalls.filter((c) => c.plugin === 'Geolocation' && c.method === 'watchPosition');
  expect(watchCalls.length).toBe(0);
  phone.assertClean();
});

test('R8/R-4: returning to foreground during a fight far from origin does NOT flee from stale position', async ({ context }) => {
  const phone = await startGame(context, false);
  await phone.sendPosition({ lat: 45.4642, lon: 9.19, accuracy: 5 });

  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.startEncounter([{ id: 'pigeon', level: 1 }]);
  });

  // Move 55 m away (> WALK_AWAY_FIGHT.flee = 60? Use 75 m to be safely past 60 m!)
  await phone.sendPosition({ lat: 45.4642 + 0.00068, lon: 9.19, accuracy: 5 });

  // Go hidden, then return visible without any fresh GPS fix
  await phone.page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });

  // Advance 12 s while position is still stale -> must NOT start walk-away timer or flee!
  await phone.page.clock.fastForward(12_000);
  const stillFighting = await phone.page.evaluate(() => {
    const app = (window as any).app;
    return {
      active: !!app.battle,
      outcome: app.battle?.outcome ?? null,
      posStale: app.posStale,
      farSince: app.farSince,
      warnedFar: app.warnedFar,
    };
  });
  expect(stillFighting.active).toBe(true);
  expect(stillFighting.outcome).toBeNull();
  expect(stillFighting.posStale).toBe(true);
  expect(stillFighting.farSince).toBeNull();
  expect(stillFighting.warnedFar).toBe(false);
  phone.assertClean();
});
