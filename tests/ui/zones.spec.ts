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

test('openZone guards entry by 60 m range, cooldown, lost, cleared, and humiliation (DES-41)', async ({ context }) => {
  const phone = await startFreshGame(context);
  const origin = { lat: 45.4642, lon: 9.19 };
  await phone.sendPosition({ ...origin, accuracy: 5 });

  // Dismiss any tutorial card so map interactions work cleanly
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.tutorial.done = true;
    app.s.tutorial.unread = null;
    app.s.tutorial.queue = [];
    app.cardOpen = false;
    document.querySelector('#sheet')?.classList.remove('open');
    document.querySelector('#sheet')?.replaceChildren();
  });

  // Helper to place a zone, render it on the map, click its marker, and inspect the sheet
  const checkZoneSheet = async (opts: {
    id: string;
    northMeters: number;
    lost?: boolean;
    cleared?: boolean;
    cooldownMs?: number;
    humiliated?: boolean;
    story?: boolean;
    tutorial?: boolean;
  }) => {
    await phone.page.evaluate((o) => {
      const app = (window as any).app;
      const baseLat = 45.4642;
      const baseLon = 9.19;
      app.s.spawns = [];
      app.s.zones.list = [];
      app.s.campaign.zone = null;
      app.s.tutorial.zone = null;
      app.s.cooldowns = {};
      app.s.humiliatedUntil = o.humiliated ? Date.now() + 60_000 : null;
      const z: any = {
        id: o.id,
        name: `Zone ${o.id}`,
        theme: 'park',
        lat: baseLat + o.northMeters / 111320,
        lon: baseLon,
        found: true,
        wave: 0,
        cleared: !!o.cleared,
        lost: o.lost ? true : undefined,
        story: o.story ? true : undefined,
        tutorial: o.tutorial ? true : undefined,
      };
      if (o.cooldownMs) app.s.cooldowns[`zone:${o.id}`] = Date.now() + o.cooldownMs;
      if (o.story) app.s.campaign.zone = z;
      else if (o.tutorial) app.s.tutorial.zone = z;
      else app.s.zones.list.push(z);
      app.renderSpawns();
      app.renderZones();
      app.map.snap();
      app.map.setPlayer(z.lat, z.lon, true);
    }, opts);

    // Click the real zone marker on the map so App invokes openZone(this, z)
    await phone.page.locator('.poi-marker.poi-hostile').first().click({ force: true });
    await expect(phone.page.locator('#sheet')).toHaveClass(/open/);
    const text = (await phone.page.locator('#sheet').textContent()) ?? '';
    const hasGoIn = await phone.page.locator('#sheet button', { hasText: 'Go in (' }).count();
    await phone.page.evaluate(() => {
      document.querySelector('#sheet')?.classList.remove('open');
      document.querySelector('#sheet')?.replaceChildren();
    });
    return { text, hasGoIn };
  };

  // 1. At 600 m: cannot enter
  const at600 = await checkZoneSheet({ id: 'z600', northMeters: 600 });
  expect(at600.hasGoIn).toBe(0);
  expect(at600.text).toContain('60 m');

  // 2. At 65 m: still outside 60 m
  const at65 = await checkZoneSheet({ id: 'z65', northMeters: 65 });
  expect(at65.hasGoIn).toBe(0);
  expect(at65.text).toContain('60 m');

  // 3. During cooldown: cannot enter (daily, story, tutorial)
  const cdDaily = await checkZoneSheet({ id: 'zcd', northMeters: 10, cooldownMs: 60_000 });
  expect(cdDaily.hasGoIn).toBe(0);
  expect(cdDaily.text).toContain('Try again in');

  const cdStory = await checkZoneSheet({ id: 'zcd-s', northMeters: 10, cooldownMs: 60_000, story: true });
  expect(cdStory.hasGoIn).toBe(0);
  expect(cdStory.text).toContain('Try again in');

  const cdTut = await checkZoneSheet({ id: 'zcd-t', northMeters: 10, cooldownMs: 60_000, tutorial: true });
  expect(cdTut.hasGoIn).toBe(0);
  expect(cdTut.text).toContain('Try again in');

  // 4. Lost daily zone: cannot enter
  const lost = await checkZoneSheet({ id: 'zlost', northMeters: 10, lost: true });
  expect(lost.hasGoIn).toBe(0);
  expect(lost.text).toContain("won't let you back in today");

  // 5. Cleared zone: cannot enter
  const cleared = await checkZoneSheet({ id: 'zclr', northMeters: 10, cleared: true });
  expect(cleared.hasGoIn).toBe(0);
  expect(cleared.text).toContain('Cleared today');

  // 6. Humiliated player within 60 m: cannot enter
  const hum = await checkZoneSheet({ id: 'zhum', northMeters: 10, humiliated: true });
  expect(hum.hasGoIn).toBe(0);
  expect(hum.text).toContain('humiliated');

  // 7. Available daily zone at 10 m: CAN enter
  const ok = await checkZoneSheet({ id: 'zok', northMeters: 10 });
  expect(ok.hasGoIn).toBe(1);

  phone.assertClean();
});
