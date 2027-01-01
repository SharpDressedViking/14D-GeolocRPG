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

test('result screen does not modify the save (DES-39, RISK-8)', async ({ context }) => {
  const phone = await startFreshGame(context);

  const snapshots = await phone.page.evaluate(() => {
    const app = (window as any).app;
    // Close any open tutorial card so combat can start
    app.s.tutorial.unread = null;
    app.s.tutorial.queue = [];
    app.cardOpen = false;
    document.querySelector('#sheet')?.classList.remove('open');
    document.querySelector('#sheet')?.replaceChildren();

    const beforeSave = JSON.parse(localStorage.getItem('urbanrpg.save')!);
    const fledBefore = beforeSave.journal.fled;
    const coinsBefore = beforeSave.coins;

    app.startEncounter([{ id: 'pigeon', level: 1 }]);
    const b = app.battle;
    // Finish the fight via walkAway -> settleBattle
    app.battleOrigin = { lat: 45, lon: 9 };
    app.pos = { lat: 46, lon: 9, accuracy: 5 };
    app.lastPosTime = Date.now();
    app.lastPosSimulated = true;
    app.checkWalkAway(Date.now());
    app.checkWalkAway(Date.now() + 11_000);
    app.renderCombat();
    const afterSettleRaw = localStorage.getItem('urbanrpg.save')!;
    const afterSettle = JSON.parse(afterSettleRaw);

    app.endBattle(false);
    const afterCloseRaw = localStorage.getItem('urbanrpg.save')!;
    const afterClose = JSON.parse(afterCloseRaw);
    return {
      fledBefore,
      fledAfterSettle: afterSettle.journal.fled,
      coinsBefore,
      coinsAfterSettle: afterSettle.coins,
      coinsAfterClose: afterClose.coins,
      afterSettle,
      afterClose,
      outcome: b.outcome,
    };
  });

  expect(snapshots.outcome).toBe('fled');
  // settle ran exactly ONCE (guards against double settle)
  expect(snapshots.fledAfterSettle).toBe(snapshots.fledBefore + 1);
  // Closing the result screen must not change ANY field of the save (including coins)
  expect(snapshots.afterClose).toEqual(snapshots.afterSettle);
  phone.assertClean();
});

test('exception in settle stops writes and reloads (DES-39)', async ({ context }) => {
  const phone = await startFreshGame(context);
  const saveBefore = await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'));

  // Trigger a thrown error during settleBattle by corrupting journal.fights temporarily in memory
  const reloaded = phone.page.waitForNavigation({ waitUntil: 'domcontentloaded' });
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.tutorial.unread = null;
    app.s.tutorial.queue = [];
    app.cardOpen = false;
    document.querySelector('#sheet')?.classList.remove('open');
    document.querySelector('#sheet')?.replaceChildren();

    app.startEncounter([{ id: 'pigeon', level: 1 }]);
    // Make settle throw by breaking s.journal temporarily (not saved)
    app.s.journal = null;
    app.battleOrigin = { lat: 45, lon: 9 };
    app.pos = { lat: 46, lon: 9, accuracy: 5 };
    app.lastPosTime = Date.now();
    app.lastPosSimulated = true;
    try {
      app.checkWalkAway(Date.now());
      app.checkWalkAway(Date.now() + 11_000);
    } catch {
      // expected: stopWriting + reload triggered
    }
  });
  await reloaded;

  const saveAfter = await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'));
  expect(JSON.parse(saveAfter!).journal.fled).toEqual(JSON.parse(saveBefore!).journal.fled);
});
