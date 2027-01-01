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

test('INV-14: no finds, daily rewards, place visits, or zone reset during combat; applied in DES-36 order on closing result', async ({ context }) => {
  const phone = await startGame(context);

  const res = await phone.page.evaluate(() => {
    const app = (window as any).app;
    const baseTime = Date.now();
    const d = new Date(baseTime);
    const today = d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
    app.s.walk.day = today;
    app.s.walk.today = 950;
    app.s.walk.goalsClaimed = 0;
    app.s.coins = 0;

    // Yesterday's daily zone — must NOT be replaced during combat even if midnight passes
    const oldZoneId = 'old-day-zone';
    app.s.zones.day = '2026-06-14';
    app.s.zones.list = [
      {
        id: oldZoneId,
        name: 'Yesterday Zone',
        theme: 'queue',
        place: 'Old Square',
        lat: 45.4642,
        lon: 9.19,
        found: true,
        wave: 0,
        cleared: false,
        run: false,
      },
    ];

    // Add a POI right at the player's arrival point for delivery/visit check
    app.pois = [{ id: 'poi-arrival', name: 'Arrival Cafe', type: 'tavern', lat: 45.4651, lon: 9.19 }];
    app.inRange.clear();

    app.startEncounter([{ id: 'pigeon', level: 1 }]);
    // Record order of operations during endBattle
    const callOrder: string[] = [];
    const origUpdateRange = app.updateRange.bind(app);
    const origUpdateWorld = app.updateWorld.bind(app);
    const origLog = app.s.log.length;
    app.updateRange = function () {
      callOrder.push(`updateRange(goals=${app.s.walk.goalsClaimed})`);
      return origUpdateRange();
    };
    app.updateWorld = function () {
      callOrder.push(`updateWorld(inRange=${app.inRange.has('poi-arrival')})`);
      return origUpdateWorld();
    };

    // Walk 100 m while in combat -> reaches 1 km daily goal AND stands on top of poi-arrival
    app.handlePosition({ lat: 45.4642, lon: 9.19, accuracy: 5, time: baseTime, simulated: true, teleport: true });
    app.handlePosition({ lat: 45.4651, lon: 9.19, accuracy: 5, time: baseTime + 5000, simulated: true });

    const goalsDuringCombat = app.s.walk.goalsClaimed;
    const coinsDuringCombat = app.s.coins;
    const inRangeDuringCombat = app.inRange.has('poi-arrival');
    const zoneDuringCombat = app.s.zones.list[0]?.id ?? null;

    // Close battle result screen -> DES-36 order: daily rewards -> updateRange -> updateWorld
    app.battle.outcome = 'win';
    app.battle.phase = 'over';
    app.endBattle(false);
    const goalsAfterCombat = app.s.walk.goalsClaimed;
    const coinsAfterCombat = app.s.coins;
    const inRangeAfterCombat = app.inRange.has('poi-arrival');
    const zoneDayAfterCombat = app.s.zones.day;
    const logIncreased = app.s.log.length > origLog;

    return {
      goalsDuringCombat,
      coinsDuringCombat,
      inRangeDuringCombat,
      zoneDuringCombat,
      goalsAfterCombat,
      coinsAfterCombat,
      inRangeAfterCombat,
      zoneDayAfterCombat,
      today,
      logIncreased,
      callOrder,
    };
  });

  expect(res.goalsDuringCombat).toBe(0);
  expect(res.coinsDuringCombat).toBe(0);
  expect(res.inRangeDuringCombat).toBe(false);
  expect(res.zoneDuringCombat).toBe('old-day-zone');

  expect(res.goalsAfterCombat).toBeGreaterThanOrEqual(1);
  expect(res.coinsAfterCombat).toBeGreaterThan(0);
  expect(res.inRangeAfterCombat).toBe(true);
  expect(res.zoneDayAfterCombat).toBe(res.today);
  expect(res.logIncreased).toBe(true);

  // Strict DES-36 order: rewards claimed before updateRange, updateRange before updateWorld
  expect(res.callOrder.length).toBeGreaterThanOrEqual(2);
  expect(res.callOrder[0]).toContain('updateRange(goals=1)');
  expect(res.callOrder[1]).toContain('updateWorld(inRange=true)');

  phone.assertClean();
});

test('visits are ignored while Humiliated and backward clock is fixed on next tick (DES-36)', async ({ context }) => {
  const phone = await startGame(context);

  const res = await phone.page.evaluate(() => {
    const app = (window as any).app;
    const now = Date.now();

    // Humiliated ignores place visits
    app.s.humiliatedUntil = now + 60_000;
    app.pois = [{ id: 'poi-test', name: 'Tavern', type: 'tavern', lat: 45.4642, lon: 9.19 }];
    app.inRange.clear();
    app.updateRange();
    const visitedWhileHumiliated = app.s.journal?.places?.length ?? 0;

    // Backward clock: lastRegenAt and zone cooldown far in the future, lastTimerAt > now
    app.s.lastRegenAt = now + 3_600_000;
    app.s.cooldowns['zone:clock-test'] = now + 2 * 3_600_000;
    app.lastTimerAt = now + 10_000;
    app.onTimer();
    const regenAfterFix = app.s.lastRegenAt;
    const cdAfterFix = app.s.cooldowns['zone:clock-test'];

    return { visitedWhileHumiliated, regenAfterFix, cdAfterFix, now };
  });

  expect(res.visitedWhileHumiliated).toBe(0);
  // Must actually have been corrected down to ~now / max 30 min (only fixClock clamps cooldowns)
  expect(res.regenAfterFix).toBeLessThanOrEqual(res.now + 1000);
  expect(res.regenAfterFix).toBeGreaterThanOrEqual(res.now - 5000);
  expect(res.cdAfterFix).toBeLessThanOrEqual(res.now + 30 * 60_000 + 1000);
  phone.assertClean();
});

test('DES-37: resources recover while on the battle result screen', async ({ context }) => {
  const phone = await startGame(context);

  const res = await phone.page.evaluate(() => {
    const app = (window as any).app;
    const now = Date.now();
    // Deplete player dignity below max
    app.s.player.cur.dignity = 1;
    // Start a non-zone battle and finish it (result screen open)
    app.startEncounter([{ id: 'pigeon', level: 1 }]);
    app.battle.enemies[0].hp = 1;
    app.battle.actor = app.battle.party[0].key;
    app.battle.phase = 'input';
    app.combatAction({ type: 'attack', target: app.battle.enemies[0].key });
    const hasOutcome = !!app.battle?.outcome;
    const dignityBefore = app.s.player.cur.dignity;

    // Simulate 10 minutes elapsed on the result screen
    app.s.lastRegenAt = now - 10 * 60_000;
    app.lastTimerAt = now - 1000;
    app.onTimer();
    const dignityAfter = app.s.player.cur.dignity;

    return { hasOutcome, dignityBefore, dignityAfter };
  });

  expect(res.hasOutcome).toBe(true);
  expect(res.dignityAfter).toBeGreaterThan(res.dignityBefore);
  phone.assertClean();
});
