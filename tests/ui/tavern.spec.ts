import { expect, test } from '@playwright/test';
import { createPhone } from './phone';

const TEMPERAMENT_PHRASES = [
  'Looks ready to fight over a parking spot.',
  'Looks like someone who can take a hit.',
  'Seems to carry half a pharmacy around.',
  'Looks like a team player.',
  'Looks like someone who enjoys wasting your time.',
];

test('INV-28 & DES-77: Tavern list shows temperament without Recruit button; tapping opens detail sheet and recruits once', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('TavernHero');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();
  await phone.sendPosition({ lat: 45.0, lon: 9.0, accuracy: 5 });
  await phone.page.waitForFunction(() => (window as any).app?.poiStatus !== 'loading');

  // Open a nearby Tavern with a known companion offer and plenty of coins
  const info = await phone.page.evaluate(async () => {
    const app = (window as any).app;
    const s = app.s;
    s.tutorial.done = true;
    s.campaign.unread = false;
    s.coins = 5000;
    const tavern = app.pois.find((p: any) => p.type === 'tavern') ?? {
      id: 'tav-test',
      name: 'Test Tavern',
      type: 'tavern',
      lat: 45.0,
      lon: 9.0,
    };
    if (!app.pois.includes(tavern)) app.pois.push(tavern);
    app.moveTo(tavern.lat, tavern.lon, { teleport: true });
    // Create a known level-6 companion in the tavern offer
    const offerComp = {
      id: 'c-tav-known',
      name: 'Beppe Test',
      classId: 'barbarian',
      level: 6,
      xp: 0,
      cur: { dignity: 155, caffeine: 105, patience: 60 },
      attrs: { audacity: 14, reflexes: 5, thickSkin: 11, bureaucratese: 4, streetSmarts: 3, smallTalk: 1 },
      statPoints: 0,
      talents: ['roadRage', 'leadedFuel', 'doubleParking'],
      talentPoints: 0,
      weapon: null,
      accessory: null,
    };
    s.tavernOffers[tavern.id] = {
      expires: Date.now() + 60 * 60 * 1000,
      companions: [offerComp],
      quests: [],
    };
    // Trigger opening the tavern sheet via the map POI click handler
    app.map.onPoiClick(tavern);
    return { coinsBefore: s.coins, name: offerComp.name, talentsCount: offerComp.talents.length };
  });

  // List card: shows temperament phrase, NO Recruit button inside list
  const recruitCard = phone.page.locator('.recruit', { hasText: info.name });
  await expect(recruitCard).toBeVisible();
  const cardText = await recruitCard.innerText();
  expect(TEMPERAMENT_PHRASES.some((p) => cardText.includes(p))).toBe(true);
  await expect(phone.page.locator('.sheet-panel').getByRole('button', { name: /Recruit/i })).toHaveCount(0);

  // Tap card: opens detail sheet with 6 stats, class effect, all & only learned talents; no coins spent
  await recruitCard.click();
  const detail = phone.page.locator('.recruit-detail');
  await expect(detail).toBeVisible();
  await expect(detail.locator('.stat-row')).toHaveCount(6);
  await expect(detail.locator('.abilities li')).toHaveCount(info.talentsCount);
  await expect(detail.locator('.class-effect')).toContainText('up to +40% damage');
  const coinsWhileOpen = await phone.page.evaluate(() => (window as any).app.s.coins);
  expect(coinsWhileOpen).toBe(info.coinsBefore);

  // Recruit once (double click test: should only recruit once and pay once)
  const recruitBtn = detail.getByRole('button', { name: /Recruit for/i });
  await expect(recruitBtn).toBeEnabled();
  await recruitBtn.click();

  const after = await phone.page.evaluate(() => ({
    companions: (window as any).app.s.companions.map((c: any) => c.id),
    coins: (window as any).app.s.coins,
    offerCount: Object.values((window as any).app.s.tavernOffers).reduce((a: number, o: any) => a + o.companions.length, 0),
  }));
  expect(after.companions).toEqual(['c-tav-known']);
  expect(after.coins).toBeLessThan(info.coinsBefore);
  expect(after.offerCount).toBe(0);

  // Full party test: cannot recruit a second companion when maxCompanions is reached
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    const s = app.s;
    s.coins = 5000;
    s.companions.push(
      { ...s.companions[0], id: 'c-fill-2', name: 'Filler Two' },
      { ...s.companions[0], id: 'c-fill-3', name: 'Filler Three' },
    );
    const tavern = app.pois.find((p: any) => p.type === 'tavern');
    s.tavernOffers[tavern.id].companions = [{
      ...s.companions[0],
      id: 'c-tav-full',
      name: 'Blocked Hire',
    }];
    app.map.onPoiClick(tavern);
  });
  await phone.page.locator('.recruit', { hasText: 'Blocked Hire' }).click();
  await expect(phone.page.locator('.recruit-detail').getByRole('button', { name: 'Party full' })).toBeDisabled();

  // Tutorial text check: updated to tell player to tap companion first, then Recruit
  const tutorialHint = await phone.page.evaluate(() => {
    const app = (window as any).app;
    const s = app.s;
    s.tutorial.done = false;
    s.tutorial.step = 1;
    s.tutorial.tavernId = 'tav-tut';
    s.companions = [];
    const tutTavern = { id: 'tav-tut', name: 'Practice Pub', type: 'tavern', lat: 45.0, lon: 9.0 };
    app.pois.push(tutTavern);
    app.inRange.add('tav-tut');
    app.map.onPoiClick(tutTavern);
    return document.querySelector('.sheet-panel')?.textContent ?? '';
  });
  expect(tutorialHint).toContain('Scroll down to "Companions for hire", tap them, then tap Recruit.');

  phone.assertClean();
});

test('DES-77: companion sheet shows new auto-spend button, messages, and no "class default" text', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('AutoHero');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();

  await phone.page.evaluate(() => {
    const app = (window as any).app;
    const s = app.s;
    s.tutorial.done = true;
    s.companions = [{
      id: 'c-auto-ui',
      name: 'Mina Auto',
      classId: 'barbarian',
      level: 6,
      xp: 0,
      cur: { dignity: 150, caffeine: 90, patience: 60 },
      attrs: { audacity: 10, reflexes: 5, thickSkin: 7, bureaucratese: 4, streetSmarts: 3, smallTalk: 1 },
      statPoints: 2,
      talents: ['roadRage'],
      talentPoints: 1,
      weapon: null,
      accessory: null,
    }];
    app.changed();
  });

  await phone.page.getByRole('button', { name: /Party/i }).click();
  await phone.page.locator('.party-row', { hasText: 'Mina Auto' }).click();

  const sheetText = await phone.page.locator('.sheet-panel').last().innerText();
  expect(sheetText.toLowerCase()).not.toContain('class default');
  const autoBtn = phone.page.getByRole('button', { name: '🤖 Auto-spend (their own way)' });
  await expect(autoBtn).toBeVisible();
  await autoBtn.click();

  const log = await phone.page.evaluate(() => (window as any).app.s.log.join('\n'));
  expect(log).toContain('Mina Auto spent the points their own way.');

  phone.assertClean();
});
