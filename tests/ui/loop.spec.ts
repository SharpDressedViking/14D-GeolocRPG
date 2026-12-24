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

test('INV-14: no finds, daily rewards, or zone reset during combat; applied on closing result (DES-36)', async ({ context }) => {
  const phone = await startGame(context);

  const res = await phone.page.evaluate(() => {
    const app = (window as any).app;
    const baseTime = Date.now();
    app.s.walk.day = new Date(baseTime).getFullYear() + '-' +
      String(new Date(baseTime).getMonth() + 1).padStart(2, '0') + '-' +
      String(new Date(baseTime).getDate()).padStart(2, '0');
    app.s.walk.today = 950;
    app.s.walk.goalsClaimed = 0;
    app.s.coins = 0;

    app.startEncounter([{ id: 'pigeon', level: 1 }]);
    // Walk 100 m while in combat (reaches 1 km daily goal)
    app.handlePosition({ lat: 45.4642, lon: 9.19, accuracy: 5, time: baseTime, simulated: true, teleport: true });
    app.handlePosition({ lat: 45.4651, lon: 9.19, accuracy: 5, time: baseTime + 5000, simulated: true });

    const goalsDuringCombat = app.s.walk.goalsClaimed;
    const coinsDuringCombat = app.s.coins;

    // Close battle result screen -> DES-36 claims accrued daily rewards and restarts world
    app.endBattle(false);
    const goalsAfterCombat = app.s.walk.goalsClaimed;
    const coinsAfterCombat = app.s.coins;

    return { goalsDuringCombat, coinsDuringCombat, goalsAfterCombat, coinsAfterCombat };
  });

  expect(res.goalsDuringCombat).toBe(0);
  expect(res.coinsDuringCombat).toBe(0);
  expect(res.goalsAfterCombat).toBeGreaterThanOrEqual(1);
  expect(res.coinsAfterCombat).toBeGreaterThan(0);
  phone.assertClean();
});

test('visits are ignored while Humiliated and backward clock is fixed on next tick (DES-36)', async ({ context }) => {
  const phone = await startGame(context);

  const res = await phone.page.evaluate(() => {
    const app = (window as any).app;
    const now = Date.now();
    // Set humiliated
    app.s.humiliatedUntil = now + 60_000;
    app.pois = [{ id: 'poi-test', name: 'Tavern', type: 'tavern', lat: 45.4642, lon: 9.19 }];
    app.inRange.clear();
    app.updateRange();
    const visitedWhileHumiliated = app.s.journal?.places?.length ?? 0;

    // Backward clock: lastRegenAt far in the future, lastTimerAt > now
    app.s.lastRegenAt = now + 3_600_000;
    app.lastTimerAt = now + 10_000;
    app.onTimer();
    const regenAfterFix = app.s.lastRegenAt;

    return { visitedWhileHumiliated, regenFixed: regenAfterFix <= Date.now() + 1000 };
  });

  expect(res.visitedWhileHumiliated).toBe(0);
  expect(res.regenFixed).toBe(true);
  phone.assertClean();
});
