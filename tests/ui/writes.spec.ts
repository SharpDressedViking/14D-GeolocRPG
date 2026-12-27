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

test('DES-44 writes within 5 s after change, none for wandering spawn movement alone', async ({ context }) => {
  const phone = await startFreshGame(context);

  const countWrites = async () => {
    return await phone.page.evaluate(() => (window as any).__saveWrites as number);
  };

  await phone.page.evaluate(() => {
    (window as any).__saveWrites = 0;
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k === 'urbanrpg.save') (window as any).__saveWrites++;
      return orig.call(this, k, v);
    };
  });

  // 1. Wandering spawn movement alone -> 0 writes after 6 s
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.dirty = false;
    app.renderSpawns();
  });
  await phone.page.clock.runFor(6000);
  expect(await countWrites()).toBe(0);

  // 2. Marking changed() -> writes within 5 s
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.coins += 1;
    app.changed();
  });
  await phone.page.clock.runFor(5100);
  expect(await countWrites()).toBeGreaterThanOrEqual(1);
  phone.assertClean();
});

test('DES-44 immediate write on visibilitychange hidden and battle start', async ({ context }) => {
  const phone = await startFreshGame(context);

  const res = await phone.page.evaluate(() => {
    const app = (window as any).app;
    let writes = 0;
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k === 'urbanrpg.save') writes++;
      return orig.call(this, k, v);
    };

    // Battle start writes immediately
    app.s.tutorial.unread = null;
    app.s.tutorial.queue = [];
    app.cardOpen = false;
    document.querySelector('#sheet')?.classList.remove('open');
    document.querySelector('#sheet')?.replaceChildren();
    app.startEncounter([{ id: 'pigeon', level: 1 }]);
    const afterStart = writes;

    // Going to background writes immediately
    app.dirty = true;
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    const afterHide = writes;
    return { afterStart, afterHide };
  });

  expect(res.afterStart).toBeGreaterThanOrEqual(1);
  expect(res.afterHide).toBeGreaterThan(res.afterStart);
  phone.assertClean();
});

test('DES-45 Menu shows external backup date and failure reason', async ({ context }) => {
  const phone = await startFreshGame(context);

  await phone.page.evaluate(() => {
    localStorage.setItem('urbanrpg.backup', JSON.stringify({ day: '2026-12-22', at: Date.now(), error: 'space' }));
  });

  await phone.page.locator('#btn-menu').click();
  await expect(phone.page.locator('#sheet')).toContainText('2026-12-22');
  await expect(phone.page.locator('#sheet')).toContainText('space');
  phone.assertClean();
});
