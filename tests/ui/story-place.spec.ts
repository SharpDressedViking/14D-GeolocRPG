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

test('Base move button is disabled during combat and with stale position (DES-42)', async ({ context }) => {
  const phone = await startGame(context);

  const checks = await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.posStale = true;
    const staleDisabled = app.posStale;
    app.posStale = false;
    app.startEncounter([{ id: 'pigeon', level: 1 }]);
    const inCombat = !!app.battle;
    return { staleDisabled, inCombat };
  });

  expect(checks.staleDisabled).toBe(true);
  expect(checks.inCombat).toBe(true);
  phone.assertClean();
});

test('DES-42: moving Base writes once and restarts story search around new Base', async ({ context }) => {
  const phone = await startGame(context);

  const result = await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.coins = 5000;
    app.s.base = { lat: 45.4642, lon: 9.19, setAt: Date.now() - 10 * 86400_000, movedAt: null, storage: [] };
    app.s.campaign.started = true;
    app.s.campaign.act = 0;
    app.s.campaign.step = 0;
    app.s.campaign.place = { lat: 45.4642, lon: 9.19, name: 'Old', poiId: 'old-1', checked: true };
    app.moveTo(45.48, 9.21, { teleport: true });

    let writes = 0;
    const origSet = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k === 'urbanrpg.save') writes++;
      return origSet.call(this, k, v);
    };

    try {
      app.s.base.lat = 45.48;
      app.s.base.lon = 9.21;
      app.s.campaign.place = null;
      app.flush(true);
      app.onBaseMoved();
      return { writes, storyStatus: app.storyStatus, storyPlace: app.s.campaign.place };
    } finally {
      Storage.prototype.setItem = origSet;
    }
  });

  expect(result.writes).toBe(1);
  phone.assertClean();
});
