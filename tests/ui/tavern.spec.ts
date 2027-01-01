import { expect, test } from '@playwright/test';
import { createPhone } from './phone';

const TEMPERAMENT_PHRASES = [
  'Looks ready to fight over a parking spot.',
  'Looks like someone who can take a hit.',
  'Seems to carry half a pharmacy around.',
  'Looks like a team player.',
  'Looks like someone who enjoys wasting your time.',
];

const CLASS_EFFECTS_EN: Record<string, string> = {
  barbarian: 'The more Dignity they lose, the harder they hit: up to +40% damage.',
  rogue: 'Every enemy they knock out gives the whole party 4% Dignity back.',
  cleric: 'Their heals are up to 25% stronger, the worse the patient is.',
  bard: 'At the start of their turn the whole party recovers 2% Dignity.',
  wizard: 'Always acts first. Their debuffs have a 33% chance to spread to each other enemy.',
  warrior: 'Every hit taken adds 11% damage to their next attack, up to +50%.',
};

test('INV-28 & DES-77: Tavern list shows temperament without Recruit button; tapping opens detail sheet and double-tap recruits once', async ({ context }) => {
  const phone = await createPhone(context);
  // Seed Math.random before load so game-generated tavern offers are deterministic and include a companion
  await phone.page.addInitScript(() => {
    let seed = 42;
    Math.random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  });
  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('TavernHero');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();
  await phone.sendPosition({ lat: 45.0, lon: 9.0, accuracy: 5 });
  await phone.page.waitForFunction(() => (window as any).app?.poiStatus !== 'loading');

  // Open real game-generated tavern offers until one has a companion (never hand-crafting a companion object)
  const info = await phone.page.evaluate(() => {
    const app = (window as any).app;
    const s = app.s;
    s.tutorial.done = true;
    s.campaign.unread = false;
    s.coins = 5000;
    const tavern = app.pois.find((p: any) => p.type === 'tavern');
    if (!tavern) throw new Error('No tavern POI found');
    app.moveTo(tavern.lat, tavern.lon, { teleport: true });
    let picked: any = null;
    for (let attempt = 0; attempt < 10; attempt++) {
      // Clear expired/empty offer and let the game generate a fresh one via onPoiClick
      delete s.tavernOffers[tavern.id];
      app.map.onPoiClick(tavern);
      const offer = s.tavernOffers[tavern.id];
      if (offer && offer.companions.length > 0) {
        picked = offer.companions[0];
        break;
      }
      document.querySelectorAll('.sheet .btn').forEach((b) => {
        if ((b.textContent ?? '').trim() === 'Close') (b as HTMLElement).click();
      });
    }
    if (!picked) throw new Error('Game did not generate a tavern offer with a companion');
    return {
      tavernId: tavern.id,
      coinsBefore: s.coins,
      id: picked.id,
      name: picked.name,
      classId: picked.classId,
      talentsCount: picked.talents.length,
    };
  });

  // List card: shows temperament phrase, NO Recruit button inside list
  const recruitCard = phone.page.locator('.recruit', { hasText: info.name });
  await expect(recruitCard).toBeVisible();
  const cardText = await recruitCard.innerText();
  expect(TEMPERAMENT_PHRASES.some((p) => cardText.includes(p))).toBe(true);
  await expect(phone.page.locator('.sheet-panel').getByRole('button', { name: /Recruit/i })).toHaveCount(0);

  // Tap card: opens detail sheet with 6 stats, exact DES-80 class effect, all & only learned talents; no coins spent
  await recruitCard.click();
  const detail = phone.page.locator('.recruit-detail');
  await expect(detail).toBeVisible();
  await expect(detail.locator('.stat-row')).toHaveCount(6);
  await expect(detail.locator('.abilities li')).toHaveCount(info.talentsCount);
  await expect(detail.locator('.class-effect')).toHaveText(CLASS_EFFECTS_EN[info.classId]);
  const coinsWhileOpen = await phone.page.evaluate(() => (window as any).app.s.coins);
  expect(coinsWhileOpen).toBe(info.coinsBefore);

  // True double-tap at the same screen coordinates on the Recruit button
  const recruitBtn = detail.getByRole('button', { name: /Recruit for/i });
  await recruitBtn.scrollIntoViewIfNeeded();
  await expect(recruitBtn).toBeEnabled();
  const btnLabel = await recruitBtn.innerText();
  const m = btnLabel.match(/(\d+)/);
  const expectedPrice = m ? Number(m[1]) : NaN;
  expect(expectedPrice).toBeGreaterThan(0);

  const box = await recruitBtn.boundingBox();
  expect(box).not.toBeNull();
  const cx = box!.x + box!.width / 2;
  const cy = box!.y + box!.height / 2;
  // Fire two rapid clicks on the exact same point without waiting for sheet close
  await phone.page.mouse.click(cx, cy);
  await phone.page.mouse.click(cx, cy);

  const after = await phone.page.evaluate((tavernId: string) => ({
    companions: (window as any).app.s.companions.map((c: any) => c.id),
    coins: (window as any).app.s.coins,
    offerCompIds: ((window as any).app.s.tavernOffers[tavernId]?.companions ?? []).map((c: any) => c.id),
  }), info.tavernId);
  expect(after.companions).toEqual([info.id]);
  expect(after.coins).toBe(info.coinsBefore - expectedPrice);
  expect(after.offerCompIds).not.toContain(info.id);

  // Full party test: cannot recruit when maxCompanions is reached
  await phone.page.evaluate((tavernId: string) => {
    const app = (window as any).app;
    const s = app.s;
    s.coins = 5000;
    s.companions.push(
      { ...s.companions[0], id: 'c-fill-2', name: 'Filler Two' },
      { ...s.companions[0], id: 'c-fill-3', name: 'Filler Three' },
    );
    const tavern = app.pois.find((p: any) => p.id === tavernId);
    s.tavernOffers[tavern.id].companions = [{
      ...s.companions[0],
      id: 'c-tav-full',
      name: 'Blocked Hire',
    }];
    app.map.onPoiClick(tavern);
  }, info.tavernId);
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

test('DES-77: companion sheet shows new auto-spend button, both messages (spent & saving), and no "class default" text', async ({ context }) => {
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

  // Now verify "is saving a talent point for later." toast via the real Auto-spend button.
  // We try deterministic candidate ids until one saves its single talent point (cost-2 next choice).
  let sawSavingToast = false;
  for (let i = 0; i < 60; i++) {
    await phone.page.evaluate((idx: number) => {
      const app = (window as any).app;
      const s = app.s;
      s.companions = [{
        id: `save-test-${idx}`,
        name: 'Saver Pal',
        classId: 'barbarian',
        level: 3,
        xp: 0,
        cur: { dignity: 100, caffeine: 60, patience: 60 },
        attrs: { audacity: 9, reflexes: 5, thickSkin: 6, bureaucratese: 3, streetSmarts: 3, smallTalk: 2 },
        statPoints: 0,
        talents: ['roadRage'],
        talentPoints: 1,
        weapon: null,
        accessory: null,
      }];
      app.changed();
    }, i);
    // Re-open the character sheet cleanly via Party
    const closeBtns = phone.page.locator('.sheet-panel').getByRole('button', { name: 'Close' });
    while (await closeBtns.count() > 0) await closeBtns.last().click();
    await phone.page.getByRole('button', { name: /Party/i }).click();
    await phone.page.locator('.party-row', { hasText: 'Saver Pal' }).click();
    await phone.page.getByRole('button', { name: '🤖 Auto-spend (their own way)' }).click();
    const toastText = await phone.page.locator('#toast').innerText();
    if (toastText.includes('Saver Pal is saving a talent point for later.')) {
      sawSavingToast = true;
      break;
    }
  }
  expect(sawSavingToast).toBe(true);

  phone.assertClean();
});
