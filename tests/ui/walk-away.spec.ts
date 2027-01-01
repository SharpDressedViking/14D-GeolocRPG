import { expect, test } from '@playwright/test';
import { createPhone } from './phone';

const ORIGIN = { lat: 45.4642, lon: 9.19 };
const north = (m: number) => ({ lat: ORIGIN.lat + m / 111320, lon: ORIGIN.lon, accuracy: 5 });

async function startFreshGame(context: Parameters<typeof createPhone>[0], name = 'Elena') {
  const phone = await createPhone(context);
  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill(name);
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.settings.debug = false;
    app.s.tutorial.done = true;
    app.s.tutorial.unread = null;
    app.s.tutorial.queue = [];
    app.cardOpen = false;
    document.querySelector('#sheet')?.classList.remove('open');
    document.querySelector('#sheet')?.replaceChildren();
  });
  return phone;
}

test('walk-away thresholds (40/60 fight, 80/100 zone), 10s reset, 20s freshness via simulated GPS (DES-40)', async ({ context }) => {
  const phone = await startFreshGame(context);

  const now = () => phone.page.evaluate(() => Date.now());
  const state = () => phone.page.evaluate(() => {
    const app = (window as any).app;
    return {
      warnedFar: app.warnedFar,
      farSince: app.farSince,
      outcome: app.battle?.outcome ?? null,
      log: app.battle?.log ?? [],
      toast: document.querySelector('#toast')?.textContent ?? '',
    };
  });

  // Start at origin and enter a normal fight
  await phone.sendPosition({ ...ORIGIN, accuracy: 5, time: await now() });
  await phone.page.evaluate(() => (window as any).app.startEncounter([{ id: 'pigeon', level: 1 }]));

  // 45 m: warned immediately by handlePosition (before any 1 s tick), never flees after 15 s
  await phone.sendPosition({ ...north(45), time: await now() });
  const at45 = await state();
  expect(at45.warnedFar).toBe(true);
  expect(at45.outcome).toBeNull();
  await phone.page.clock.runFor(15_000);
  expect((await state()).outcome).toBeNull();

  // 65 m (past 60 m, below 69 m): starts 10 s timer; returning to 50 m resets it
  await phone.sendPosition({ ...north(65), time: await now() });
  expect((await state()).farSince).not.toBeNull();
  await phone.page.clock.runFor(5_000);
  expect((await state()).outcome).toBeNull();
  await phone.sendPosition({ ...north(50), time: await now() });
  expect((await state()).farSince).toBeNull();
  await phone.page.clock.runFor(6_000);
  expect((await state()).outcome).toBeNull();

  // Stale fix (> 20 s old): holds > 10 s past 60 m without fleeing until a fresh fix arrives
  const staleTime = (await now()) - 21_000;
  await phone.sendPosition({ ...north(65), time: staleTime });
  await phone.page.clock.runFor(11_000); // now - staleTime == 32 s >= 20 s
  expect((await state()).outcome).toBeNull();
  // Fresh fix arrives -> flees immediately from handlePosition
  await phone.sendPosition({ ...north(65), time: await now() });
  expect((await state()).outcome).toBe('fled');

  await phone.page.evaluate(() => (window as any).app.endBattle());
  phone.assertClean();
});

test('returning to foreground resets walk-away and waits for the first new GPS position (DES-40, R8/R-4)', async ({ context }) => {
  const phone = await startFreshGame(context);

  const now = () => phone.page.evaluate(() => Date.now());
  await phone.sendPosition({ ...ORIGIN, accuracy: 5, time: await now() });
  await phone.page.evaluate(() => (window as any).app.startEncounter([{ id: 'pigeon', level: 1 }]));

  // Walk past 60 m -> timer starts
  await phone.sendPosition({ ...north(70), time: await now() });
  const beforeHide = await phone.page.evaluate(() => (window as any).app.farSince);
  expect(beforeHide).not.toBeNull();

  // Background then foreground: NO new GPS position arrives for 12 s
  await phone.setHidden(true);
  await phone.page.clock.runFor(2_000);
  await phone.setHidden(false);
  await phone.page.clock.runFor(12_000);
  const afterResumeNoFix = await phone.page.evaluate(() => ({
    outcome: (window as any).app.battle?.outcome ?? null,
    farSince: (window as any).app.farSince,
  }));
  expect(afterResumeNoFix.outcome).toBeNull();
  expect(afterResumeNoFix.farSince).toBeNull();

  // First new GPS position past 60 m restarts the timer, then 11 s flees
  await phone.sendPosition({ ...north(70), time: await now() });
  expect(await phone.page.evaluate(() => (window as any).app.farSince)).not.toBeNull();
  await phone.page.clock.runFor(11_000);
  expect(await phone.page.evaluate(() => (window as any).app.battle?.outcome ?? null)).toBe('fled');

  phone.assertClean();
});

test('zone walk-away: 80/100 m thresholds, daily lost vs story/tutorial cooldown and accurate texts (DES-40, R8/R-9)', async ({ context }) => {
  const phone = await startFreshGame(context);
  const now = () => phone.page.evaluate(() => Date.now());

  // 1. Daily zone
  await phone.sendPosition({ ...ORIGIN, accuracy: 5, time: await now() });
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    const z = { id: 'zd', name: 'Daily Z', theme: 'park', lat: 45.4642, lon: 9.19, found: true, wave: 0, cleared: false };
    app.s.zones.list.push(z);
    app.startZoneWave(z);
  });
  await phone.sendPosition({ ...north(75), time: await now() });
  expect(await phone.page.evaluate(() => (window as any).app.warnedFar)).toBe(false);
  await phone.sendPosition({ ...north(90), time: await now() });
  const dailyWarn = await phone.page.evaluate(() => ({
    warned: (window as any).app.warnedFar,
    toast: document.querySelector('#toast')?.textContent ?? '',
  }));
  expect(dailyWarn.warned).toBe(true);
  expect(dailyWarn.toast).toContain('closes for today');
  await phone.sendPosition({ ...north(110), time: await now() });
  await phone.page.clock.runFor(11_000);
  const dailyEnd = await phone.page.evaluate(() => {
    const app = (window as any).app;
    const z = app.s.zones.list.find((x: any) => x.id === 'zd');
    return { outcome: app.battle?.outcome, log: app.battle?.log ?? [], lost: z?.lost };
  });
  expect(dailyEnd.outcome).toBe('fled');
  expect(dailyEnd.lost).toBe(true);
  expect(dailyEnd.log.some((l: string) => l.includes('No second attempt today'))).toBe(true);
  await phone.page.evaluate(() => (window as any).app.endBattle());

  // 2. Story zone
  await phone.sendPosition({ ...ORIGIN, accuracy: 5, time: await now() });
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    const z = { id: 'zs', name: 'Story Z', theme: 'park', lat: 45.4642, lon: 9.19, found: true, wave: 0, cleared: false, story: true };
    app.s.campaign.zone = z;
    app.startZoneWave(z);
  });
  await phone.sendPosition({ ...north(90), time: await now() });
  const storyToast = await phone.page.evaluate(() => document.querySelector('#toast')?.textContent ?? '');
  expect(storyToast).toContain('zone resets');
  expect(storyToast).not.toContain('closes for today');
  await phone.sendPosition({ ...north(110), time: await now() });
  await phone.page.clock.runFor(11_000);
  const storyEnd = await phone.page.evaluate(() => {
    const app = (window as any).app;
    const z = app.s.campaign.zone;
    return { outcome: app.battle?.outcome, log: app.battle?.log ?? [], lost: z?.lost, cd: app.s.cooldowns['zone:zs'] ?? 0, now: Date.now() };
  });
  expect(storyEnd.outcome).toBe('fled');
  expect(storyEnd.lost).toBeUndefined();
  expect(storyEnd.cd).toBeGreaterThan(storyEnd.now);
  expect(storyEnd.log.some((l: string) => l.includes('No second attempt today'))).toBe(false);
  expect(storyEnd.log.some((l: string) => l.includes('short wait'))).toBe(true);
  await phone.page.evaluate(() => (window as any).app.endBattle());

  // 3. Tutorial zone
  await phone.sendPosition({ ...ORIGIN, accuracy: 5, time: await now() });
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    const z = { id: 'zt', name: 'Tut Z', theme: 'park', lat: 45.4642, lon: 9.19, found: true, wave: 0, cleared: false, tutorial: true };
    app.s.tutorial.zone = z;
    app.startZoneWave(z);
  });
  await phone.sendPosition({ ...north(90), time: await now() });
  const tutToast = await phone.page.evaluate(() => document.querySelector('#toast')?.textContent ?? '');
  expect(tutToast).toContain('zone resets');
  expect(tutToast).not.toContain('closes for today');
  await phone.sendPosition({ ...north(110), time: await now() });
  await phone.page.clock.runFor(11_000);
  const tutEnd = await phone.page.evaluate(() => {
    const app = (window as any).app;
    const z = app.s.tutorial.zone;
    return { outcome: app.battle?.outcome, log: app.battle?.log ?? [], lost: z?.lost, cd: app.s.cooldowns['zone:zt'] ?? 0, now: Date.now() };
  });
  expect(tutEnd.outcome).toBe('fled');
  expect(tutEnd.lost).toBeUndefined();
  expect(tutEnd.cd).toBeGreaterThan(tutEnd.now);
  expect(tutEnd.log.some((l: string) => l.includes('No second attempt today'))).toBe(false);
  expect(tutEnd.log.some((l: string) => l.includes('short wait'))).toBe(true);

  phone.assertClean();
});
