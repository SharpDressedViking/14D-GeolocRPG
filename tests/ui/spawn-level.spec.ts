import { expect, test } from '@playwright/test';
import { createPhone } from './phone';

test('map label and spawn sheet show foeLevel and update with party size', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.goto('/');

  await phone.page.locator('.name-input').fill('LevelHero');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();
  await phone.sendPosition({ lat: 45.0, lon: 9.0, accuracy: 5 });

  // Wait for app to finish loading and dismiss the initial tutorial card if shown
  await expect(phone.page.locator('#hud')).toContainText('LevelHero');
  const gotIt = phone.page.getByRole('button', { name: 'Got it' });
  if (await gotIt.isVisible().catch(() => false)) await gotIt.click();

  const spId = await phone.page.evaluate(() => {
    const app = (window as any).app;
    const s = app.s;
    s.tutorial.done = true;
    s.player.level = 5;
    s.companions = [];
    const sp = {
      id: 'sp-test',
      lat: 45.001,
      lon: 9.001,
      enemies: [{ id: 'pigeon', level: 5 }],
      expires: Date.now() + 600_000,
    };
    s.spawns = [sp];
    app.renderSpawns();
    return sp.id;
  });

  const badge = phone.page.locator('.spawn-badge').first();
  await expect(badge).toContainText('L5');

  await phone.page.evaluate(() => {
    const app = (window as any).app;
    const s = app.s;
    const c1 = { ...structuredClone(s.player), id: 'c1', name: 'Comp1' };
    const c2 = { ...structuredClone(s.player), id: 'c2', name: 'Comp2' };
    s.companions = [c1, c2];
    app.renderSpawns();
  });
  await expect(badge).toContainText('L6');

  await phone.page.locator('.spawn-marker').first().click();
  await expect(phone.page.locator('#sheet')).toContainText('Lv6');

  await phone.page.evaluate((id) => {
    const app = (window as any).app;
    const s = app.s;
    s.companions.push({ ...structuredClone(s.player), id: 'c3', name: 'Comp3' });
    app.renderSpawns();
    const sp = s.spawns.find((x: any) => x.id === id);
    if (sp) app.onSpawnClick(sp);
  }, spId);
  await expect(badge).toContainText('L7');
  await expect(phone.page.locator('#sheet')).toContainText('Lv7');

  phone.assertClean();
});
