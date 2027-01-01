import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { createPhone } from './phone';

const HERE = dirname(fileURLToPath(import.meta.url));
const V11_SAVE = JSON.parse(readFileSync(join(HERE, '..', 'saves', 'v11.json'), 'utf8'));

function makeSave(overrides: Record<string, unknown> = {}) {
  const s = structuredClone(V11_SAVE);
  s.battle = null;
  s.tutorial = { ...(s.tutorial ?? {}), done: true, step: 99, unread: null };
  s.campaign = { ...(s.campaign ?? {}), unread: null, pendingChoice: null };
  s.settings = { ...(s.settings ?? {}), debug: false };
  return { ...s, ...overrides };
}

test.describe('five paths (DES-67, NFR-11)', () => {
  test('P1: create a character — empty name rejected, OSM attribution visible, v11 saved, notifyAppReady once', async ({ context }) => {
    const phone = await createPhone(context);
    await phone.page.goto('/');
    await expect(phone.page.locator('#create')).toBeVisible();

    // Empty name is rejected
    await phone.page.locator('.name-input').fill('   ');
    await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
    await expect(phone.page.locator('#create')).toBeVisible();
    expect(await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'))).toBeNull();

    // Valid name and class
    await phone.page.locator('.name-input').fill('Aldo');
    await phone.page.locator('.class-tile').nth(1).click();
    await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
    await expect(phone.page.locator('#game')).toBeVisible();

    // First position
    await phone.sendPosition({ lat: 45.0, lon: 9.0, accuracy: 5 });
    await expect(phone.page.locator('.leaflet-control-attribution')).toContainText(/OpenStreetMap/i);

    const saved = await phone.page.evaluate(() => JSON.parse(localStorage.getItem('urbanrpg.save')!));
    expect(saved.version).toBe(11);
    expect(saved.player.name).toBe('Aldo');
    expect(typeof saved.player.classId).toBe('string');

    const readyCalls = phone.nativeCalls.filter((c) => c.plugin === 'CapacitorUpdater' && c.method === 'notifyAppReady');
    expect(readyCalls).toHaveLength(1);

    phone.assertClean();
  });

  test('P2 (INV-1): win a combat — close app on result screen, reopen, rewards/journal/spawn/battle null once', async ({ context }) => {
    const phone = await createPhone(context);
    const coinsBefore = 100;
    const save = makeSave({
      lastPos: { lat: 45.0, lon: 9.0 },
      coins: coinsBefore,
      player: {
        ...V11_SAVE.player,
        level: 10,
        cur: { dignity: 200, caffeine: 100, patience: 100 },
      },
      spawns: [{
        id: 'sp-p2',
        lat: 45.00018,
        lon: 9.0,
        enemies: [{ id: 'pigeon', level: 1 }],
        expires: Date.parse('2026-06-15T12:00:00+02:00'),
      }],
    });
    await phone.context.addInitScript((raw) => {
      if (!localStorage.getItem('urbanrpg.save')) {
        localStorage.setItem('urbanrpg.save', raw);
      }
    }, JSON.stringify(save));

    await phone.page.goto('/');
    await expect(phone.page.locator('#game')).toBeVisible();
    await phone.sendPosition({ lat: 45.0, lon: 9.0, accuracy: 5 });

    // Record baseline before starting combat via map marker tap
    const beforeJournal = await phone.page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('urbanrpg.save')!);
      return s.journal?.fightsWon ?? 0;
    });
    const beforeCoins = await phone.page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('urbanrpg.save')!);
      return s.coins as number;
    });

    const marker = phone.page.locator('.spawn-marker.in-range').first();
    await expect(marker).toBeVisible();
    await marker.click({ force: true });
    await expect(phone.page.locator('#combat')).toBeVisible();

    // Attack until victory result screen appears (DES-67 P2: tap Attack, then tap enemy)
    let sawContinue = false;
    for (let i = 0; i < 30; i++) {
      const done = await phone.page.locator('#combat .btn.primary', { hasText: /continue/i }).isVisible().catch(() => false);
      if (done) {
        sawContinue = true;
        break;
      }
      const atk = phone.page.locator('#combat button', { hasText: /Attack/i }).first();
      if (await atk.isVisible().catch(() => false) && await atk.isEnabled().catch(() => false)) {
        await atk.click();
        const foe = phone.page.locator('#combat .fighter.enemy.selectable').first();
        if (await foe.isVisible().catch(() => false)) {
          await foe.click();
        }
      }
      await phone.page.clock.runFor(900);
    }
    expect(sawContinue).toBe(true);

    const beforeReopen = await phone.page.evaluate(() => JSON.parse(localStorage.getItem('urbanrpg.save')!));
    expect(beforeReopen.battle).toBeNull();
    expect(beforeReopen.spawns.some((x: any) => x.id === 'sp-p2')).toBe(false);
    expect(beforeReopen.coins).toBeGreaterThan(beforeCoins);
    const journalAfterWin = beforeReopen.journal?.fightsWon ?? 0;
    expect(journalAfterWin).toBe(beforeJournal + 1);

    // Close app on result screen (real renderer crash) and reopen
    const reopened = await phone.reopen();
    await expect(reopened.locator('#game')).toBeVisible();
    const afterReopen = await reopened.evaluate(() => JSON.parse(localStorage.getItem('urbanrpg.save')!));
    expect(afterReopen.battle).toBeNull();
    expect(afterReopen.spawns.some((x: any) => x.id === 'sp-p2')).toBe(false);
    expect(afterReopen.coins).toBe(beforeReopen.coins);
    const journalAfterReopen = afterReopen.journal?.fightsWon ?? 0;
    expect(journalAfterReopen).toBe(journalAfterWin);

    phone.assertClean();
  });

  test('P3 (INV-4): close and resume combat with companion — resources not recovered, fight concludes', async ({ context }) => {
    const phone = await createPhone(context);
    const save = makeSave({
      lastPos: { lat: 45.0, lon: 9.0 },
      player: {
        ...V11_SAVE.player,
        level: 5,
        cur: { dignity: 120, caffeine: 60, patience: 60 },
      },
      companions: [{
        ...structuredClone(V11_SAVE.companions[0]),
        id: 'comp-p3',
        name: 'Bice',
        classId: 'bard',
        level: 5,
        cur: { dignity: 100, caffeine: 50, patience: 50 },
      }],
      spawns: [{
        id: 'sp-p3',
        lat: 45.0,
        lon: 9.0,
        enemies: [{ id: 'pigeon', level: 2 }, { id: 'pigeon', level: 2 }],
        expires: Date.parse('2026-06-15T12:00:00+02:00'),
      }],
    });
    await phone.context.addInitScript((raw) => {
      if (!localStorage.getItem('urbanrpg.save')) {
        localStorage.setItem('urbanrpg.save', raw);
      }
    }, JSON.stringify(save));

    await phone.page.goto('/');
    await expect(phone.page.locator('#game')).toBeVisible();
    await phone.sendPosition({ lat: 45.0, lon: 9.0, accuracy: 5 });

    // Start combat by tapping the spawn marker on the map
    const marker = phone.page.locator('.spawn-marker.in-range').first();
    await expect(marker).toBeVisible();
    await marker.click({ force: true });
    await expect(phone.page.locator('#combat')).toBeVisible();

    // Play 2 turns using player buttons
    for (let i = 0; i < 2; i++) {
      const atk = phone.page.locator('#combat button', { hasText: /Attack/i }).first();
      if (await atk.isVisible().catch(() => false) && await atk.isEnabled().catch(() => false)) {
        await atk.click();
        const foe = phone.page.locator('#combat .fighter.enemy.selectable').first();
        if (await foe.isVisible().catch(() => false)) {
          await foe.click();
        }
      }
      await phone.page.clock.runFor(900);
    }

    const beforeClose = await phone.page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('urbanrpg.save')!);
      return {
        battle: s.battle,
        playerDignity: s.player.cur.dignity,
        compDignity: s.companions[0].cur.dignity,
      };
    });
    expect(beforeClose.battle).not.toBeNull();
    expect(beforeClose.battle.party.length).toBeGreaterThanOrEqual(2);

    // Reopen 1 hour later (real renderer crash) — resources, statuses, turn must match (INV-4)
    const reopened = await phone.reopen({ clockIso: '2026-06-15T11:00:00+02:00' });
    await expect(reopened.locator('#combat')).toBeVisible();
    const afterResume = await reopened.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('urbanrpg.save')!);
      return {
        battle: s.battle,
        playerDignity: s.player.cur.dignity,
        compDignity: s.companions[0].cur.dignity,
      };
    });
    expect(afterResume.battle).not.toBeNull();
    expect(afterResume.battle.turnNo).toBe(beforeClose.battle.turnNo);
    expect(afterResume.battle.actor).toBe(beforeClose.battle.actor);
    expect(afterResume.battle.party.length).toBe(beforeClose.battle.party.length);
    expect(afterResume.battle.party.map((u: any) => ({ id: u.id, statuses: u.statuses }))).toEqual(
      beforeClose.battle.party.map((u: any) => ({ id: u.id, statuses: u.statuses })),
    );
    expect(afterResume.battle.enemies.map((e: any) => ({ id: e.id, cur: e.cur, statuses: e.statuses }))).toEqual(
      beforeClose.battle.enemies.map((e: any) => ({ id: e.id, cur: e.cur, statuses: e.statuses })),
    );
    expect(afterResume.playerDignity).toBe(beforeClose.playerDignity);
    expect(afterResume.compDignity).toBe(beforeClose.compDignity);

    // Conclude combat via player buttons
    let finished = false;
    for (let i = 0; i < 60; i++) {
      const cont = reopened.locator('#combat .btn.primary').first();
      if (await cont.isVisible().catch(() => false)) {
        const label = (await cont.textContent()) ?? '';
        if (/continue|close|back|ok/i.test(label)) {
          await cont.click();
          finished = true;
          break;
        }
      }
      const atk = reopened.locator('#combat button', { hasText: /Attack/i }).first();
      if (await atk.isVisible().catch(() => false) && await atk.isEnabled().catch(() => false)) {
        await atk.click();
        const foe = reopened.locator('#combat .fighter.enemy.selectable').first();
        if (await foe.isVisible().catch(() => false)) {
          await foe.click();
        }
      }
      await reopened.clock.runFor(900);
    }
    expect(finished).toBe(true);
    const afterEnd = await reopened.evaluate(() => JSON.parse(localStorage.getItem('urbanrpg.save')!));
    expect(afterEnd.battle).toBeNull();

    phone.assertClean();
  });

  test('P4: use a tavern — within 25 m paid rest works, at 30 m rest is not offered', async ({ context }) => {
    const phone = await createPhone(context);
    const save = makeSave({
      lastPos: { lat: 45.0002, lon: 9.0002 },
      coins: 200,
      player: {
        ...V11_SAVE.player,
        level: 5,
        cur: { dignity: 10, caffeine: 5, patience: 5 },
      },
      spawns: [],
    });
    await phone.context.addInitScript((raw) => {
      if (!localStorage.getItem('urbanrpg.save')) {
        localStorage.setItem('urbanrpg.save', raw);
      }
    }, JSON.stringify(save));

    await phone.page.goto('/');
    await expect(phone.page.locator('#game')).toBeVisible();
    // Send position right at Bar Prova (from mock Overpass places.json: 45.0002, 9.0002)
    await phone.sendPosition({ lat: 45.0002, lon: 9.0002, accuracy: 5 });

    // Wait for Bar Prova to arrive from the mock Overpass network and render on the map
    const tavernMarker = phone.page.locator('.poi-marker.poi-tavern').first();
    await expect(tavernMarker).toBeVisible();
    await tavernMarker.click({ force: true });
    await expect(phone.page.locator('#sheet.open')).toBeVisible();
    // Dismiss story arrival card ("Ask Around · 1/3") if it opened on top of Bar Prova (DES-43)
    const okBtn = phone.page.locator('#sheet button', { hasText: /^OK$/ });
    if (await okBtn.isVisible().catch(() => false)) {
      await okBtn.click();
      await phone.page.clock.runFor(100);
    }
    if (!(await phone.page.locator('#sheet .btn.list').first().isVisible().catch(() => false))) {
      await tavernMarker.click({ force: true });
      await expect(phone.page.locator('#sheet.open')).toBeVisible();
    }

    const beforeRest = await phone.page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('urbanrpg.save')!);
      return { coins: s.coins as number, dignity: s.player.cur.dignity as number, caffeine: s.player.cur.caffeine as number };
    });

    // Click the first paid rest button and verify displayed cost matches coins deducted
    const restBtn = phone.page.locator('#sheet .btn.list').first();
    await expect(restBtn).toBeVisible();
    const restText = (await restBtn.textContent()) ?? '';
    const restHtml = await restBtn.innerHTML();
    const costMatch = restText.match(/🪙\s*(\d+)/) ?? restText.match(/·\s*(\d+)/) ?? restHtml.match(/(\d+)\s*<\/b>/);
    expect(costMatch, `restText=${restText}`).not.toBeNull();
    const displayedCost = Number(costMatch![1]);
    await restBtn.click();

    await phone.page.clock.runFor(5100);
    const afterRest = await phone.page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('urbanrpg.save')!);
      return { coins: s.coins as number, dignity: s.player.cur.dignity as number, caffeine: s.player.cur.caffeine as number };
    });
    expect(afterRest.coins).toBe(beforeRest.coins - displayedCost);
    expect(afterRest.dignity > beforeRest.dignity || afterRest.caffeine > beforeRest.caffeine).toBe(true);

    // Move 30 m away via GPS and reopen the tavern panel: rest must NOT be offered (DES-67 P4)
    await phone.page.locator('#sheet .icon-btn').last().click().catch(() => {});
    await phone.sendPosition({ lat: 45.0002 + 30 / 111320, lon: 9.0002, accuracy: 5 });
    await phone.page.clock.runFor(200);
    await tavernMarker.click({ force: true });
    await expect(phone.page.locator('#sheet.open')).toBeVisible();
    await expect(phone.page.locator('#sheet .btn.list')).toHaveCount(0);

    phone.assertClean();
  });

  test('P5 (INV-2): restore a backup — unreadable text kept in identical copy, foreign file rejected, valid file restores', async ({ context }) => {
    const phone = await createPhone(context);
    const corruptText = '{corrupt-save-p5-do-not-lose';
    await phone.context.addInitScript((raw) => {
      if (!sessionStorage.getItem('__p5_seeded')) {
        sessionStorage.setItem('__p5_seeded', '1');
        localStorage.setItem('urbanrpg.save', raw);
      }
    }, corruptText);

    await phone.page.goto('/');
    await expect(phone.page.locator('.recovery-block')).toBeVisible();

    // INV-2: corrupt text preserved identically in an internal copy
    const copyMatch = await phone.page.evaluate((expected) => {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('urbanrpg.copy.unreadable.')) {
          const env = JSON.parse(localStorage.getItem(k)!);
          if (env.text === expected) return true;
        }
      }
      return false;
    }, corruptText);
    expect(copyMatch).toBe(true);

    // Foreign file rejected without changing urbanrpg.save
    const fileInput = phone.page.locator('.recovery-file');
    await fileInput.setInputFiles({
      name: 'foreign.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ hello: 'world' })),
    });
    await expect(phone.page.locator('.recovery-msg')).toBeVisible();
    expect(await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'))).toBe(corruptText);

    // Valid external file restores and reloads into game (V11_SAVE battle has a different build, so R2/R-12 warns before reloading)
    const validSave = makeSave({ battle: V11_SAVE.battle, player: { ...V11_SAVE.player, name: 'RestoredHero' } });
    await fileInput.setInputFiles({
      name: 'backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(validSave)),
    });
    const confirmBox = phone.page.locator('.recovery-confirm');
    await expect(confirmBox).toBeVisible();
    await expect(confirmBox).toContainText('The saved battle could not be restored and will be cancelled.');
    await Promise.all([
      phone.page.waitForEvent('load'),
      confirmBox.getByRole('button', { name: 'Continue' }).click(),
    ]);
    await expect(phone.page.locator('#game')).toBeVisible();
    const afterRestore = await phone.page.evaluate(() => JSON.parse(localStorage.getItem('urbanrpg.save')!));
    expect(afterRestore.player.name).toBe('RestoredHero');

    phone.assertClean();
  });
});
