import { expect, test } from '@playwright/test';
import { createPhone } from './phone';

test('DES-84: class effect shown at creation, in character sheet, and Quorum for Committee Chair', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.goto('/');

  // Character creation class card
  await expect(phone.page.locator('.class-detail .class-effect')).toBeVisible();
  const creationEffect = await phone.page.locator('.class-detail .class-effect').innerText();
  expect(creationEffect.length).toBeGreaterThan(10);

  await phone.page.locator('.name-input').fill('EffectHero');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();

  // Add Committee Chair unique companion
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    const s = app.s;
    s.tutorial.done = true;
    s.companions.push({
      id: 'c-chair-ui',
      unique: 'committeeChair',
      name: 'The Committee Chair',
      classId: 'wizard',
      level: 26,
      xp: 0,
      cur: { dignity: 400, caffeine: 200, patience: 200 },
      attrs: { audacity: 4, reflexes: 1, thickSkin: 7, bureaucratese: 35, streetSmarts: 3, smallTalk: 30 },
      statPoints: 0,
      talents: ['pointOfOrder', 'motionCarried', 'readMinutes', 'secondCall', 'adjourned'],
      talentPoints: 0,
      weapon: null,
      accessory: null,
    });
    app.changed();
  });

  // Player character sheet shows class effect (DES-80)
  await phone.page.getByRole('button', { name: /Party/i }).click();
  await phone.page.locator('.party-row', { hasText: 'EffectHero' }).click();
  await expect(phone.page.locator('.character-sheet .class-effect')).toBeVisible();
  const playerEffect = await phone.page.locator('.character-sheet .class-effect').innerText();
  expect(playerEffect.length).toBeGreaterThan(10);

  // Back to Party, open Committee Chair sheet -> shows Quorum (DES-83)
  await phone.page.locator('.sheet-panel').last().getByRole('button', { name: 'Close' }).click();
  await phone.page.locator('.party-row', { hasText: 'The Committee Chair' }).click();
  await expect(phone.page.locator('.character-sheet .class-effect')).toContainText('Quorum');

  phone.assertClean();
});

test('DES-84: once-per-fight disabled notes and no "threat" text in combat (even in debug mode)', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('ChairHero');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();

  await phone.page.evaluate(() => {
    const app = (window as any).app;
    const s = app.s;
    s.tutorial.done = true;
    s.settings.debug = true;
    const chair = {
      id: 'c-chair-fight',
      unique: 'committeeChair',
      name: 'The Committee Chair',
      classId: 'wizard',
      level: 26,
      xp: 0,
      cur: { dignity: 400, caffeine: 200, patience: 200 },
      attrs: { audacity: 4, reflexes: 1, thickSkin: 7, bureaucratese: 35, streetSmarts: 3, smallTalk: 30 },
      statPoints: 0,
      talents: ['pointOfOrder', 'motionCarried', 'readMinutes', 'secondCall', 'adjourned'],
      talentPoints: 0,
      weapon: null,
      accessory: null,
    };
    s.companions = [chair];
    // Start a real battle via app.startEncounter
    app.startEncounter([{ id: 'pigeon', level: 1 }]);
    const b = app.battle;
    // Put Chair first to act, with adjourned already used and nobody KO'd
    const chairComb = b.party.find((p: any) => p.char.id === 'c-chair-fight');
    for (const c of [...b.party, ...b.enemies]) c.next = 999;
    chairComb.next = 0;
    chairComb.uses = { adjourned: 1 };
    b.activeKey = chairComb.key;
    b.phase = 'input';
    app.renderCombat();
  });

  // Whole combat screen (including debug mode) must never contain "threat"
  const combatText = await phone.page.locator('#combat').innerText();
  expect(combatText.toLowerCase()).not.toContain('threat');

  // Open Ability menu
  await phone.page.getByRole('button', { name: /Ability/i }).click();
  const secondCallBtn = phone.page.locator('.controls .btn.list', { hasText: 'Second Call' });
  const adjournedBtn = phone.page.locator('.controls .btn.list', { hasText: 'Meeting Adjourned' });
  await expect(secondCallBtn).toBeDisabled();
  await expect(secondCallBtn).toContainText('Nobody to pick up');
  await expect(adjournedBtn).toBeDisabled();
  await expect(adjournedBtn).toContainText('Used this fight');

  const menuText = await phone.page.locator('#combat').innerText();
  expect(menuText.toLowerCase()).not.toContain('threat');

  phone.assertClean();
});
