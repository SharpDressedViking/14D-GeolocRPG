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

test('walk-away thresholds (40/60 fight, 80/100 zone), 10s reset, 20s freshness, daily lost vs story/tutorial cooldown', async ({ context }) => {
  const phone = await startFreshGame(context);

  const res = await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.tutorial.done = true;
    app.s.tutorial.unread = null;
    app.s.tutorial.queue = [];
    app.cardOpen = false;
    document.querySelector('#sheet')?.classList.remove('open');
    document.querySelector('#sheet')?.replaceChildren();

    const origin = { lat: 45.4642, lon: 9.19 };
    const north = (m: number) => ({ lat: origin.lat + m / 111320, lon: origin.lon, accuracy: 5 });
    const t0 = Date.now();

    // 1. Normal fight: 40/60 m thresholds and 10 s reset
    app.s.settings.debug = false;
    app.pos = origin;
    app.lastPosTime = t0;
    app.lastPosSimulated = false;
    app.startEncounter([{ id: 'pigeon', level: 1 }]);
    const b1 = app.battle;

    // 45 m -> warned, not fled even after 15 s
    app.pos = north(45);
    app.lastPosTime = t0;
    app.checkWalkAway(t0);
    app.checkWalkAway(t0 + 15_000);
    const warnedAt45 = app.warnedFar;
    const stillFightingAt45 = !b1.outcome;

    // 70 m -> starts 10 s timer
    app.pos = north(70);
    app.lastPosTime = t0 + 15_000;
    app.checkWalkAway(t0 + 15_000);
    // Return to 50 m before 10 s -> resets timer
    app.pos = north(50);
    app.lastPosTime = t0 + 20_000;
    app.checkWalkAway(t0 + 20_000);
    const resetTimer = app.farSince === null;

    // 70 m again, hold 10 s with stale fix (> 20 s old) -> does NOT flee yet
    app.pos = north(70);
    app.lastPosTime = t0; // stale relative to t0 + 35_000
    app.checkWalkAway(t0 + 25_000);
    app.checkWalkAway(t0 + 35_000);
    const waitedForFreshFix = !b1.outcome;

    // Fresh fix arrives -> flees immediately
    app.lastPosTime = t0 + 35_000;
    app.checkWalkAway(t0 + 36_000);
    const fledWhenFresh = b1.outcome === 'fled';
    app.endBattle();

    // 2. Daily zone: 80/100 m thresholds; walk-away sets lost = true
    const zDaily = { id: 'zd', name: 'Daily Z', theme: 'park', lat: origin.lat, lon: origin.lon, found: true, wave: 0, cleared: false };
    app.s.zones.list.push(zDaily);
    app.pos = origin;
    app.lastPosTime = t0 + 40_000;
    app.startZoneWave(zDaily);
    const b2 = app.battle;
    // 75 m -> safe (no warning)
    app.pos = north(75);
    app.lastPosTime = t0 + 40_000;
    app.checkWalkAway(t0 + 40_000);
    const dailySafeAt75 = !app.warnedFar && !b2.outcome;
    // 90 m -> warned
    app.pos = north(90);
    app.checkWalkAway(t0 + 41_000);
    const dailyWarnedAt90 = app.warnedFar && !b2.outcome;
    // 110 m for 10 s -> fled & daily zone lost
    app.pos = north(110);
    app.lastPosTime = t0 + 52_000;
    app.checkWalkAway(t0 + 42_000);
    app.checkWalkAway(t0 + 52_000);
    const dailyLost = b2.outcome === 'fled' && zDaily.lost === true;
    app.endBattle();

    // 3. Story zone: walk-away sets cooldown, NOT lost
    const zStory = { id: 'zs', name: 'Story Z', theme: 'park', lat: origin.lat, lon: origin.lon, found: true, wave: 0, cleared: false, story: true };
    app.s.campaign.zone = zStory;
    app.pos = north(110);
    app.lastPosTime = t0 + 65_000;
    app.startZoneWave(zStory);
    const b3 = app.battle;
    app.checkWalkAway(t0 + 55_000);
    app.checkWalkAway(t0 + 65_000);
    const storyOnlyCooldown = b3.outcome === 'fled' && !zStory.lost && (app.s.cooldowns['zone:zs'] ?? 0) > t0 + 65_000;
    app.endBattle();

    // 4. Tutorial zone: walk-away sets cooldown, NOT lost
    const zTut = { id: 'zt', name: 'Tut Z', theme: 'park', lat: origin.lat, lon: origin.lon, found: true, wave: 0, cleared: false, tutorial: true };
    app.s.tutorial.zone = zTut;
    app.pos = north(110);
    app.lastPosTime = t0 + 80_000;
    app.startZoneWave(zTut);
    const b4 = app.battle;
    app.checkWalkAway(t0 + 70_000);
    app.checkWalkAway(t0 + 80_000);
    const tutOnlyCooldown = b4.outcome === 'fled' && !zTut.lost && (app.s.cooldowns['zone:zt'] ?? 0) > t0;
    app.endBattle();

    return { warnedAt45, stillFightingAt45, resetTimer, waitedForFreshFix, fledWhenFresh, dailySafeAt75, dailyWarnedAt90, dailyLost, storyOnlyCooldown, tutOnlyCooldown };
  });

  expect(res).toEqual({
    warnedAt45: true,
    stillFightingAt45: true,
    resetTimer: true,
    waitedForFreshFix: true,
    fledWhenFresh: true,
    dailySafeAt75: true,
    dailyWarnedAt90: true,
    dailyLost: true,
    storyOnlyCooldown: true,
    tutOnlyCooldown: true,
  });
  phone.assertClean();
});
