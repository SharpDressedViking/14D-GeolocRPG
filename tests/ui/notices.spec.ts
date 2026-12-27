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
    app.renderHud();
  });

  const texts = await phone.page.locator('#banners .banner').allTextContents();
  expect(texts.length).toBeGreaterThanOrEqual(4);
  expect(texts[0]).toMatch(/Game not saved/i);
  expect(texts[1]).toMatch(/GPS/i);
  expect(texts[2]).toMatch(/Humiliated/i);
  expect(texts[3]).toMatch(/Offline/i);

  // Still visible after another failed write attempt
  await phone.page.evaluate(() => (window as any).app.flush(true));
  expect(await phone.page.locator('#banners .banner').first().textContent()).toMatch(/Game not saved/i);

  // Restore setItem -> next flush succeeds and clears save-failed banner
  await phone.page.evaluate(() => {
    Storage.prototype.setItem = (window as any).__origSet;
    (window as any).app.flush(true);
  });
  const afterTexts = await phone.page.locator('#banners .banner').allTextContents();
  expect(afterTexts.some((t) => /Game not saved/i.test(t))).toBe(false);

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
    savedAfter: JSON.parse(localStorage.getItem('urbanrpg.save')!).savedAt,
  }));

  expect(info.throws).toBeGreaterThanOrEqual(3);
  expect(info.toasts).toBe(1);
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
