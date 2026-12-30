import { expect, test } from '@playwright/test';
import { createPhone } from './phone';

const CLASS_EFFECTS_EN: Record<string, string> = {
  Barbarian: 'The more Dignity they lose, the harder they hit: up to +40% damage.',
  Rogue: 'Every enemy they knock out gives the whole party 4% Dignity back.',
  Cleric: 'Their heals are up to 25% stronger, the worse the patient is.',
  Bard: 'At the start of their turn the whole party recovers 2% Dignity.',
  Wizard: 'Always acts first. Their debuffs have a 33% chance to spread to each other enemy.',
  Warrior: 'Every hit taken adds 11% damage to their next attack, up to +50%.',
};

const CLASS_EFFECTS_IT: Record<string, string> = {
  Barbarian: 'Più Dignità perde, più colpisce forte: fino a +40% danni.',
  Rogue: 'Ogni nemico che mette KO ridà a tutto il gruppo il 4% di Dignità.',
  Cleric: 'Le sue cure rendono fino al 25% in più, quanto peggio sta chi le riceve.',
  Bard: "All'inizio del suo turno tutto il gruppo recupera il 2% di Dignità.",
  Wizard: 'Agisce sempre per primo. I suoi malus hanno il 33% di estendersi a ogni altro nemico.',
  Warrior: "Ogni colpo subito aggiunge l'11% di danni al prossimo attacco, fino a +50%.",
};

const QUORUM_EN = 'Quorum: while the whole party is standing, it takes 10% less damage.';
const QUORUM_IT = 'Numero Legale: finché tutto il gruppo è in piedi, subisce il 10% di danni in meno.';

/** Strips only the allowed ability name "Doxxing Threat" and asserts no other "threat" appears. */
function assertNoThreatText(screenText: string, label: string) {
  const withoutAllowed = screenText.replace(/Doxxing Threat/gi, '');
  expect(withoutAllowed.toLowerCase(), `Unexpected "threat" text in ${label}`).not.toContain('threat');
}

test('DES-84: exact DES-80 class effects at creation, character sheet, Tavern window, and DES-83 Quorum (EN)', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.addInitScript(() => {
    let seed = 7;
    Math.random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  });
  await phone.page.goto('/');

  // Creation screen: verify exact DES-80 text for ALL 6 classes
  for (const [clsName, expected] of Object.entries(CLASS_EFFECTS_EN)) {
    const tile = phone.page.locator('.class-tile', { hasText: new RegExp(clsName, 'i') });
    await tile.click();
    await expect(phone.page.locator('.class-detail .class-effect')).toHaveText(expected);
  }

  // Pick Warrior and start
  await phone.page.locator('.class-tile', { hasText: /Warrior/i }).click();
  await phone.page.locator('.name-input').fill('EffectHero');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();
  await phone.sendPosition({ lat: 45.0, lon: 9.0, accuracy: 5 });
  await phone.page.waitForFunction(() => (window as any).app?.poiStatus !== 'loading');

  // Add Committee Chair unique companion
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    const s = app.s;
    s.tutorial.done = true;
    s.campaign.unread = false;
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

  // Dismiss tutorial guide popup if shown after position fix
  const gotIt = phone.page.locator('#sheet').getByRole('button', { name: 'Got it' });
  if (await gotIt.isVisible().catch(() => false)) await gotIt.click();

  // Player character sheet shows exact DES-80 class effect
  await phone.page.getByRole('button', { name: /Party/i }).click();
  await phone.page.locator('.party-row', { hasText: 'EffectHero' }).click();
  await expect(phone.page.locator('.character-sheet .class-effect')).toHaveText(CLASS_EFFECTS_EN.Warrior);

  // Committee Chair sheet shows exact DES-83 Quorum text
  await phone.page.locator('.sheet-panel').last().getByRole('button', { name: 'Close' }).click();
  await phone.page.locator('.party-row', { hasText: 'The Committee Chair' }).click();
  await expect(phone.page.locator('.character-sheet .class-effect')).toHaveText(QUORUM_EN);

  // Close Party sheets before opening Tavern
  const closeBtns = phone.page.locator('.sheet-panel').getByRole('button', { name: 'Close' });
  while (await closeBtns.count() > 0) await closeBtns.last().click();

  // Tavern companion detail sheet shows exact DES-80 effect
  const tavInfo = await phone.page.evaluate(() => {
    const app = (window as any).app;
    const s = app.s;
    const tavern = app.pois.find((p: any) => p.type === 'tavern');
    app.moveTo(tavern.lat, tavern.lon, { teleport: true });
    let picked: any = null;
    for (let i = 0; i < 10; i++) {
      delete s.tavernOffers[tavern.id];
      app.map.onPoiClick(tavern);
      const offer = s.tavernOffers[tavern.id];
      if (offer?.companions.length) {
        picked = offer.companions[0];
        break;
      }
      document.querySelectorAll('.sheet .btn').forEach((b) => {
        if ((b.textContent ?? '').trim() === 'Close') (b as HTMLElement).click();
      });
    }
    return { name: picked.name, classId: picked.classId };
  });
  await phone.page.locator('.recruit', { hasText: tavInfo.name }).click();
  const key = tavInfo.classId.charAt(0).toUpperCase() + tavInfo.classId.slice(1);
  await expect(phone.page.locator('.recruit-detail .class-effect')).toHaveText(CLASS_EFFECTS_EN[key]);

  phone.assertClean();
});

test('DES-84: exact Italian DES-80/DES-83 effects, DES-84 disabled notes, and no "threat" across entire combat (EN & IT, debug on)', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('ChairHero');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();

  // Add Committee Chair, enable debug mode, and switch to Italian via Menu (real user flow)
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    const s = app.s;
    s.tutorial.done = true;
    s.campaign.unread = false;
    s.settings.debug = true;
    s.companions = [{
      id: 'c-chair-it',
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
    }];
    app.changed();
  });
  await phone.page.locator('#btn-menu').click();
  await phone.page.getByRole('button', { name: 'Italiano' }).click();
  await phone.page.locator('.sheet-panel').last().getByRole('button', { name: 'Chiudi' }).click();

  await phone.page.getByRole('button', { name: /Gruppo/i }).click();
  await phone.page.locator('.party-row', { hasText: 'ChairHero' }).click();
  const heroClass = await phone.page.evaluate(() => {
    const cid = (window as any).app.s.player.classId;
    return cid.charAt(0).toUpperCase() + cid.slice(1);
  });
  await expect(phone.page.locator('.character-sheet .class-effect')).toHaveText(CLASS_EFFECTS_IT[heroClass]);
  await phone.page.locator('.sheet-panel').last().getByRole('button', { name: 'Chiudi' }).click();
  await phone.page.locator('.party-row', { hasText: /Presidente del Comitato/i }).click();
  await expect(phone.page.locator('.character-sheet .class-effect')).toHaveText(QUORUM_IT);

  // Start real battle in Italian with debug ON
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    document.querySelectorAll('.sheet .btn').forEach((b) => {
      if ((b.textContent ?? '').trim() === 'Chiudi') (b as HTMLElement).click();
    });
    app.startEncounter([{ id: 'pigeon', level: 5 }]);
  });

  // Check combat start (IT, debug ON)
  assertNoThreatText(await phone.page.locator('#combat').innerText(), 'combat start (IT)');

  // Force Chair turn with adjourned used and nobody KO'd -> verify Italian disabled notes
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    const b = app.battle;
    const chairComb = b.party.find((p: any) => p.char.unique === 'committeeChair');
    for (const c of [...b.party, ...b.enemies]) c.next = 999;
    chairComb.next = 0;
    chairComb.uses = { adjourned: 1 };
    b.actor = chairComb.key;
    b.phase = 'input';
    app.renderCombat();
  });
  assertNoThreatText(await phone.page.locator('#combat').innerText(), 'chair turn (IT)');

  await phone.page.getByRole('button', { name: /Abilità/i }).click();
  const secondCallIt = phone.page.locator('.controls .btn.list', { hasText: 'Seconda Convocazione' });
  const adjournedIt = phone.page.locator('.controls .btn.list', { hasText: 'Seduta Aggiornata' });
  await expect(secondCallIt).toBeDisabled();
  await expect(secondCallIt).toContainText('Nessuno da rialzare');
  await expect(adjournedIt).toBeDisabled();
  await expect(adjournedIt).toContainText('Già usata in questo scontro');
  assertNoThreatText(await phone.page.locator('#combat').innerText(), 'chair ability menu (IT)');

  phone.assertClean();
});

test('DES-84: English disabled notes and no "threat" across entire combat with non-zero threat and after first hit (debug on)', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('ChairHero');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();

  await phone.page.evaluate(() => {
    const app = (window as any).app;
    const s = app.s;
    s.tutorial.done = true;
    s.campaign.unread = false;
    s.settings.debug = true;
    s.companions = [{
      id: 'c-chair-en',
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
    }];
    app.startEncounter([{ id: 'pigeon', level: 5 }]);
    const b = app.battle;
    const chairComb = b.party.find((p: any) => p.char.unique === 'committeeChair');
    for (const c of [...b.party, ...b.enemies]) c.next = 999;
    chairComb.next = 0;
    chairComb.uses = { adjourned: 1 };
    b.actor = chairComb.key;
    b.phase = 'input';
    // Populate non-zero threat to verify no counter appears after first hit
    b.threat = { [chairComb.key]: [{ round: b.round, amount: 0.75 }] };
    app.renderCombat();
  });

  assertNoThreatText(await phone.page.locator('#combat').innerText(), 'combat with non-zero threat (EN)');
  await phone.page.getByRole('button', { name: /Ability/i }).click();
  const secondCallEn = phone.page.locator('.controls .btn.list', { hasText: 'Second Call' });
  const adjournedEn = phone.page.locator('.controls .btn.list', { hasText: 'Meeting Adjourned' });
  await expect(secondCallEn).toBeDisabled();
  await expect(secondCallEn).toContainText('Nobody to pick up');
  await expect(adjournedEn).toBeDisabled();
  await expect(adjournedEn).toContainText('Used this fight');
  assertNoThreatText(await phone.page.locator('#combat').innerText(), 'ability menu with non-zero threat (EN)');

  // Execute a real attack so combat progresses past the first hit with threat populated
  await phone.page.getByRole('button', { name: '← Back' }).click();
  await phone.page.getByRole('button', { name: /Attack/i }).click();
  await phone.page.waitForTimeout(300);
  assertNoThreatText(await phone.page.locator('#combat').innerText(), 'combat after first hit (EN)');

  phone.assertClean();
});
