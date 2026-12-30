import { expect, test } from '@playwright/test';
import { createPhone } from './phone';

async function startFreshGame(context: Parameters<typeof createPhone>[0], name = 'Elena') {
  const phone = await createPhone(context);
  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill(name);
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();
  return phone;
}

test('fixed banners follow DES-46 order and save-failed persists until a write succeeds', async ({ context }) => {
  const phone = await startFreshGame(context);

  // Trigger all 4 banner categories at once: save failed, GPS warning, Humiliated, offline
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.humiliatedUntil = Date.now() + 10 * 60 * 1000;
    app.online = false;
    app.gpsStatus = 'denied';
    app.s.settings.debug = false;

    const origSet = Storage.prototype.setItem;
    (window as any).__origSet = origSet;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k === 'urbanrpg.save') throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      return origSet.call(this, k, v);
    };
    app.flush(true);
  });

  // Save-failed banner appears immediately on failed write, in DES-46 order
  const texts = await phone.page.locator('#banners .banner').allTextContents();
  expect(texts.length).toBeGreaterThanOrEqual(4);
  expect(texts[0]).toMatch(/Game not saved/i);
  expect(texts[1]).toMatch(/GPS/i);
  expect(texts[2]).toMatch(/Humiliated/i);
  expect(texts[3]).toMatch(/Offline/i);

  // Advance clock across a timer tick while writes still fail -> banner MUST remain visible
  await phone.page.clock.runFor(1500);
  expect(await phone.page.locator('#banners .banner').first().textContent()).toMatch(/Game not saved/i);

  // Weak GPS signal banner & stale places banner (when online)
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.gpsStatus = 'ok';
    app.realFix = { lat: 45, lon: 9, accuracy: 250, time: Date.now() };
    app.online = true;
    app.poiStatus = 'stale';
    app.renderHud();
  });
  const weakTexts = await phone.page.locator('#banners .banner').allTextContents();
  expect(weakTexts[0]).toMatch(/Game not saved/i);
  expect(weakTexts[1]).toMatch(/Weak GPS signal/i);
  expect(weakTexts[2]).toMatch(/Humiliated/i);
  expect(weakTexts[3]).toMatch(/Places from your last visit/i);

  // Restore setItem -> next flush succeeds and clears save-failed banner
  await phone.page.evaluate(() => {
    Storage.prototype.setItem = (window as any).__origSet;
    (window as any).app.flush(true);
  });
  const afterTexts = await phone.page.locator('#banners .banner').allTextContents();
  expect(afterTexts.some((t) => /Game not saved/i.test(t))).toBe(false);

  phone.assertClean();
});

test('save-failed banner stays visible during combat (DES-46)', async ({ context }) => {
  const phone = await startFreshGame(context);
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    const origSet = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k === 'urbanrpg.save') throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      return origSet.call(this, k, v);
    };
    app.startEncounter([{ id: 'pigeon', level: 1 }]);
  });

  await expect(phone.page.locator('#combat')).toBeVisible();
  await expect(phone.page.locator('#banners .banner.save-failed')).toBeVisible();
  const zOrder = await phone.page.evaluate(() => {
    const b = Number(getComputedStyle(document.getElementById('banners')!).zIndex);
    const c = Number(getComputedStyle(document.getElementById('combat')!).zIndex);
    return { b, c };
  });
  expect(zOrder.b).toBeGreaterThan(zOrder.c);

  phone.assertClean();
});

test('repeated exception in loop shows one toast, keeps saving, and sends no telemetry (INV-22)', async ({ context }) => {
  const phone = await startFreshGame(context);
  const reqsBefore = phone.externalRequests.length;
  const savedBefore = await phone.page.evaluate(() => JSON.parse(localStorage.getItem('urbanrpg.save')!).savedAt);

  await phone.page.evaluate(() => {
    const app = (window as any).app;
    (window as any).__toastCount = 0;
    const toastEl = document.getElementById('toast')!;
    const obs = new MutationObserver(() => {
      if (toastEl.classList.contains('show') && /Something went wrong/i.test(toastEl.textContent ?? '')) {
        (window as any).__toastCount++;
      }
    });
    obs.observe(toastEl, { attributes: true, childList: true, characterData: true, subtree: true });

    const orig = app.updateWorld.bind(app);
    (window as any).__tickThrows = 0;
    app.updateWorld = () => {
      (window as any).__tickThrows++;
      throw new Error('forced-loop-error-inv22');
    };
    (window as any).__restoreUpdateWorld = () => {
      app.updateWorld = orig;
    };
    app.changed();
  });

  // Advance clock across 6 seconds so onTimer throws multiple times and 5s flush runs
  await phone.page.clock.runFor(6500);

  const info = await phone.page.evaluate(() => ({
    throws: (window as any).__tickThrows,
    toasts: (window as any).__toastCount,
    toastText: document.getElementById('toast')?.textContent ?? '',
    savedAfter: JSON.parse(localStorage.getItem('urbanrpg.save')!).savedAt,
  }));

  expect(info.throws).toBeGreaterThanOrEqual(3);
  expect(info.toasts).toBe(1);
  expect(info.toastText).not.toContain('forced-loop-error-inv22');
  expect(info.savedAfter).toBeGreaterThan(savedBefore);

  // Console.error captured the exception, and NO network request reported it (INV-22)
  expect(phone.consoleErrors.some((e) => e.includes('forced-loop-error-inv22'))).toBe(true);
  const newReqs = phone.externalRequests.slice(reqsBefore);
  for (const r of newReqs) {
    expect(`${r.url} ${r.postData ?? ''}`).not.toMatch(/forced-loop-error-inv22/);
  }
  expect(phone.badNetwork).toEqual([]);

  phone.assertClean({ consoleErrors: true });
});

test('unexpected error in GPS fix is caught without leaking message', async ({ context }) => {
  const phone = await startFreshGame(context, 'GpsErr');
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.settings.debug = false;
    app.handlePosition = () => {
      throw new Error('gps-secret-detail');
    };
  });
  await phone.sendPosition({ lat: 45.0, lon: 9.0, accuracy: 5 });
  const toastText = await phone.page.locator('#toast').textContent();
  expect(toastText).toMatch(/Something went wrong/i);
  expect(toastText).not.toContain('gps-secret-detail');
  expect(phone.consoleErrors.some((e) => e.includes('gps-secret-detail'))).toBe(true);
  phone.assertClean({ consoleErrors: true });
});

test('window error event is caught without leaking message', async ({ context }) => {
  const phone = await startFreshGame(context, 'WinErr');
  await phone.page.evaluate(() => {
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('window-secret-detail'), message: 'window-secret-detail' }));
  });
  const toastText = await phone.page.locator('#toast').textContent();
  expect(toastText).toMatch(/Something went wrong/i);
  expect(toastText).not.toContain('window-secret-detail');
  expect(phone.consoleErrors.some((e) => e.includes('window-secret-detail'))).toBe(true);
  phone.assertClean({ consoleErrors: true });
});

test('unhandledrejection event is caught without leaking message', async ({ context }) => {
  const phone = await startFreshGame(context, 'RejErr');
  await phone.page.evaluate(() => {
    const ev = new Event('unhandledrejection') as any;
    ev.reason = new Error('rejection-secret-detail');
    window.dispatchEvent(ev);
  });
  const toastText = await phone.page.locator('#toast').textContent();
  expect(toastText).toMatch(/Something went wrong/i);
  expect(toastText).not.toContain('rejection-secret-detail');
  expect(phone.consoleErrors.some((e) => e.includes('rejection-secret-detail'))).toBe(true);
  phone.assertClean({ consoleErrors: true });
});

test('combatAction separates disallowed actions from internal errors (DES-46)', async ({ context }) => {
  const phone = await startFreshGame(context, 'CbtErr');
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.startEncounter([{ id: 'pigeon', level: 1 }]);
  });
  // Disallowed action shows reason without console.error
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.battle.phase = 'input';
    app.battle.active = app.battle.party[0].id;
    app.combatAction({ type: 'attack', target: 'nonexistent-target' });
  });
  expect(await phone.page.locator('#toast').textContent()).toMatch(/Invalid target/i);
  expect(phone.consoleErrors).toEqual([]);

  // Internal error (non-iterable enemies) logs to console.error and hides detail
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.battle.phase = 'input';
    app.battle.active = app.battle.party[0].id;
    app.battle.enemies = null;
    app.combatAction({ type: 'attack', target: 'e1' });
  });
  const toastText = await phone.page.locator('#toast').textContent();
  expect(toastText).toMatch(/Something went wrong/i);
  expect(toastText).not.toMatch(/iterable|null|Cannot read/i);
  expect(phone.consoleErrors.length).toBeGreaterThanOrEqual(1);
  phone.assertClean({ consoleErrors: true });
});

test('backup error messages do not show raw codes (DES-46)', async ({ context }) => {
  const phone = await startFreshGame(context, 'Codes');
  for (const code of ['space', 'permission', 'io']) {
    await phone.page.evaluate((err) => {
      localStorage.setItem('urbanrpg.backup', JSON.stringify({ day: '2026-06-15', error: err }));
    }, code);
    await phone.page.locator('#btn-menu').click();
    const text = await phone.page.locator('#sheet .recovery-block').textContent();
    expect(text).toMatch(/Last backup failed/i);
    expect(text).not.toContain(`(${code})`);
    await phone.page.locator('#sheet .sheet-head .icon-btn').click();
  }
  phone.assertClean();
});

test('App.s is never replaced, and import / new game reload the page', async ({ context }) => {
  const phone = await startFreshGame(context, 'Original');

  const exportText = await phone.page.evaluate(() => {
    (window as any).__origState = (window as any).app.s;
    (window as any).__marker = 'before-reload';
    const copy = JSON.parse(localStorage.getItem('urbanrpg.save')!);
    copy.player.name = 'ImportedHero';
    return JSON.stringify(copy);
  });

  // Send a position and trigger HUD changes; App.s reference must stay identical
  await phone.sendPosition({ lat: 45.0, lon: 9.0, accuracy: 5 });
  const sameRef = await phone.page.evaluate(() => (window as any).app.s === (window as any).__origState);
  expect(sameRef).toBe(true);

  // Dismiss the tutorial welcome card opened by the first position, if visible
  const gotIt = phone.page.getByRole('button', { name: 'Got it' });
  if (await gotIt.isVisible().catch(() => false)) {
    await gotIt.click();
  }

  // Open Menu -> Save, import save -> confirm -> page reloads
  await phone.page.locator('#btn-menu').click();
  const menuBlock = phone.page.locator('#sheet .recovery-block');
  await menuBlock.locator('textarea').nth(1).fill(exportText);
  await menuBlock.getByRole('button', { name: /Import \(replaces current game\)/ }).click();
  await expect(menuBlock.locator('.recovery-confirm')).toBeVisible();

  await Promise.all([
    phone.page.waitForEvent('load'),
    menuBlock.getByRole('button', { name: 'Confirm replace' }).click(),
  ]);
  await expect(phone.page.locator('#hud')).toContainText('ImportedHero');
  const markerAfterImport = await phone.page.evaluate(() => (window as any).__marker);
  expect(markerAfterImport).toBeUndefined();

  // New game (double tap) reloads the page
  await phone.page.evaluate(() => {
    (window as any).__marker2 = 'before-reset';
  });
  await phone.page.locator('#btn-menu').click();
  const resetBtn = phone.page.getByRole('button', { name: /New game \(deletes save\)/ });
  await resetBtn.click();
  await Promise.all([
    phone.page.waitForEvent('load'),
    resetBtn.click(),
  ]);
  await expect(phone.page.locator('#create')).toBeVisible();
  const markerAfterReset = await phone.page.evaluate(() => (window as any).__marker2);
  expect(markerAfterReset).toBeUndefined();

  phone.assertClean();
});
