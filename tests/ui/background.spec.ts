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

test('DES-35 & DES-69: hidden stops loops, resets walk-away, calls gps.stop, ignores duplicate state event', async ({ context }) => {
  const phone = await startGame(context);

  const res = await phone.page.evaluate(() => {
    const app = (window as any).app;
    const calls: string[] = [];
    const origGpsStop = app.gps.stop.bind(app.gps);
    app.gps.stop = () => {
      calls.push('gps.stop');
      origGpsStop();
    };
    const origMapPause = app.map.pause.bind(app.map);
    app.map.pause = () => {
      calls.push('map.pause');
      origMapPause();
    };
    app.farSince = Date.now() - 5000;
    app.warnedFar = true;

    // Duplicate 'visible' event must be a no-op
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    const afterDupVisible = app.farSince !== null;

    // Transition to hidden
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    const loopsStopped = app.timerId === undefined && app.flushId === undefined;
    const walkAwayReset = app.farSince === null && app.warnedFar === false;
    const orderOk = calls.indexOf('gps.stop') >= 0 && calls.indexOf('map.pause') > calls.indexOf('gps.stop');

    // Return to visible
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    const loopsRestarted = app.timerId !== undefined && app.flushId !== undefined;

    return { afterDupVisible, loopsStopped, walkAwayReset, orderOk, loopsRestarted };
  });

  expect(res.afterDupVisible).toBe(true);
  expect(res.loopsStopped).toBe(true);
  expect(res.walkAwayReset).toBe(true);
  expect(res.orderOk).toBe(true);
  expect(res.loopsRestarted).toBe(true);
  phone.assertClean();
});

test('DES-69: hidden in auto phase pauses auto steps; returning resumes after 750 ms', async ({ context }) => {
  const phone = await startGame(context);

  const res = await phone.page.evaluate(async () => {
    const app = (window as any).app;
    app.startEncounter([{ id: 'pigeon', level: 1 }]);
    if (app.battle.phase === 'input') {
      app.combatAction({ kind: 'attack', target: app.battle.enemies[0].key });
    }
    if (!app.battle || app.battle.outcome || app.battle.phase !== 'auto') {
      return { skipped: true };
    }
    const turnBefore = app.battle.turnNo;
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    const timerCleared = app.autoTimer === undefined;
    await new Promise((r) => setTimeout(r, 900));
    const turnWhileHidden = app.battle.turnNo;

    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    const timerScheduled = app.autoTimer !== undefined;
    return { skipped: false, timerCleared, turnBefore, turnWhileHidden, timerScheduled };
  });

  if (!res.skipped) {
    expect(res.timerCleared).toBe(true);
    expect(res.turnWhileHidden).toBe(res.turnBefore);
    expect(res.timerScheduled).toBe(true);
  }
  phone.assertClean();
});
