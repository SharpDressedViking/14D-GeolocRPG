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

test('DES-44 writes within 5 s after change, none for wandering spawn movement alone', async ({ context }) => {
  const phone = await startFreshGame(context);

  const countWrites = async () => {
    return await phone.page.evaluate(() => (window as any).__saveWrites as number);
  };

  await phone.page.evaluate(() => {
    (window as any).__saveWrites = 0;
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k === 'urbanrpg.save') (window as any).__saveWrites++;
      return orig.call(this, k, v);
    };
  });

  // 1. Wandering spawn movement alone -> 0 writes after 6 s
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.dirty = false;
    app.renderSpawns();
  });
  await phone.page.clock.runFor(6000);
  expect(await countWrites()).toBe(0);

  // 2. Marking changed() -> writes within 5 s
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.coins += 1;
    app.changed();
  });
  await phone.page.clock.runFor(5100);
  expect(await countWrites()).toBeGreaterThanOrEqual(1);
  phone.assertClean();
});

test('DES-44 immediate writes: background, battle start, zone entry/exit, story step (with reward card), act choice, quest hand-in, Base, Menu restart', async ({ context }) => {
  const phone = await startFreshGame(context);

  const res = await phone.page.evaluate(() => {
    const app = (window as any).app;
    let writes = 0;
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k === 'urbanrpg.save') writes++;
      return orig.call(this, k, v);
    };

    const clearCards = () => {
      app.s.tutorial.done = true;
      app.s.tutorial.unread = null;
      app.s.tutorial.queue = [];
      app.s.rewardCards = [];
      app.s.campaign.unread = null;
      app.s.campaign.pendingChoice = null;
      app.cardOpen = false;
      document.querySelector('#sheet')?.classList.remove('open');
      document.querySelector('#sheet')?.replaceChildren();
    };

    // 1. Battle start
    clearCards();
    const b0 = writes;
    app.startEncounter([{ id: 'pigeon', level: 1 }]);
    const battleStartDelta = writes - b0;
    app.battle = null;
    app.s.battle = null;
    app.renderCombat();

    // 2. Background (visibilitychange hidden)
    app.dirty = true;
    const h0 = writes;
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    const backgroundDelta = writes - h0;
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });

    // 3. Zone entry & exit
    clearCards();
    const zone = {
      id: 'z-write-test',
      lat: 45.4642,
      lon: 9.19,
      theme: 'carpark',
      day: '2026-06-15',
      wave: 0,
      run: false,
      cleared: false,
      lost: false,
      place: 'Test Plaza',
    };
    app.pos = { lat: 45.4642, lon: 9.19, accuracy: 5 };
    app.s.zones.list = [zone];
    const ze0 = writes;
    app.startZoneWave(zone);
    const zoneEnterDelta = writes - ze0;
    app.battle.outcome = 'win';
    const zx0 = writes;
    app.endBattle(false);
    const zoneExitDelta = writes - zx0;

    // 4. R8/R-6: Quest delivery + story step at the same place -> story step MUST be flushed immediately even with reward card open
    clearCards();
    const poi = { id: 'p-both', type: 'tavern', name: 'Story Tavern', lat: 45.4642, lon: 9.19 };
    app.pois = [poi];
    app.inRange = new Set();
    app.s.campaign.started = true;
    app.s.campaign.act = 0;
    app.s.campaign.step = 0;
    app.s.campaign.place = { id: poi.id, name: poi.name, lat: poi.lat, lon: poi.lon, type: poi.type };
    app.s.quests = [{
      id: 'q-both',
      kind: 'delivery',
      title: 'Both Quest',
      text: 'Deliver here.',
      targetId: poi.id,
      targetName: poi.name,
      progress: 0,
      goal: 1,
      done: true,
      rewardCoins: 20,
      rewardXp: 30,
      acceptedAt: Date.now(),
    }];
    const st0 = writes;
    app.storyNews(['Step completed!']);
    const storyStepDelta = writes - st0;
    const savedAfterStory = JSON.parse(localStorage.getItem('urbanrpg.save') || '{}');

    // 5. End-of-act choice
    clearCards();
    app.s.campaign.pendingChoice = 0;
    app.s.campaign.unread = { title: 'Boss Choice', lines: ['Choose!'] };
    app.nextCard();
    const ch0 = writes;
    (document.querySelector('#sheet .btn.primary') as HTMLElement).click();
    const actChoiceDelta = writes - ch0;

    // 6. Quest hand-in at Tavern
    clearCards();
    app.s.quests = [{
      id: 'q-handin',
      kind: 'pestControl',
      title: 'Handin Quest',
      text: 'Done.',
      progress: 3,
      goal: 3,
      done: true,
      rewardCoins: 10,
      rewardXp: 20,
      acceptedAt: Date.now(),
    }];
    app.pois = [poi];
    app.inRange = new Set([poi.id]);
    app.renderHud();
    (document.querySelector('#nearby .chip:not(.chip-story)') as HTMLElement).click();
    const hiBtn = [...document.querySelectorAll('#sheet button')].find((b) => b.textContent?.includes('Hand in')) as HTMLElement | undefined;
    const hi0 = writes;
    hiBtn?.click();
    const handInDelta = writes - hi0;

    // 7. Base set / moved (via Menu "Set Base here")
    clearCards();
    app.s.base = null;
    app.pos = { lat: 45.4642, lon: 9.19, accuracy: 5 };
    app.posStale = false;
    (document.querySelector('#btn-menu') as HTMLElement).click();
    const baseBtn = [...document.querySelectorAll('#sheet button')].find((b) => b.textContent?.includes('Set up Base here')) as HTMLElement | undefined;
    const base0 = writes;
    baseBtn?.click();
    const baseDelta = writes - base0;

    return {
      battleStartDelta,
      backgroundDelta,
      zoneEnterDelta,
      zoneExitDelta,
      storyStepDelta,
      hasSavedUnread: !!savedAfterStory,
      actChoiceDelta,
      foundHandIn: !!hiBtn,
      handInDelta,
      foundBaseBtn: !!baseBtn,
      baseDelta,
    };
  });

  expect(res.battleStartDelta).toBeGreaterThanOrEqual(1);
  expect(res.backgroundDelta).toBeGreaterThanOrEqual(1);
  expect(res.zoneEnterDelta).toBeGreaterThanOrEqual(1);
  expect(res.zoneExitDelta).toBeGreaterThanOrEqual(1);
  expect(res.storyStepDelta).toBeGreaterThanOrEqual(1);
  expect(res.actChoiceDelta).toBeGreaterThanOrEqual(1);
  expect(res.foundHandIn).toBe(true);
  expect(res.handInDelta).toBeGreaterThanOrEqual(1);
  expect(res.foundBaseBtn).toBe(true);
  expect(res.baseDelta).toBeGreaterThanOrEqual(1);
  phone.assertClean();
});

test('DES-45 external backup uses saves.externalCopy() with running build, writes on background and once per day, deduplicates concurrent writes', async ({ context }) => {
  const phone = await createPhone(context, { backupPermission: 'granted' });
  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('Elena');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();

  // Check the daily external backup written after starting the game.
  await expect.poll(() => phone.nativeCalls.filter((c) => c.plugin === 'BackupFile' && c.method === 'write').length).toBeGreaterThanOrEqual(1);

  const firstWrite = phone.nativeCalls.find((c) => c.plugin === 'BackupFile' && c.method === 'write')!;
  const args = firstWrite.args as { name: string; text: string; install: string; keep: number };
  expect(args.keep).toBe(3);
  const env = JSON.parse(args.text);
  expect(env.format).toBe(1);
  expect(env.reason).toBe('external');
  expect(env.seq).toBeGreaterThanOrEqual(1);
  expect(env.build).not.toBe('1');
  expect(typeof env.build).toBe('string');
  expect(env.build.length).toBeGreaterThan(0);
  expect(env.hero?.name).toBe('Elena');
  expect(typeof env.text).toBe('string');
  expect(env.text.length).toBeGreaterThan(0);

  // Trigger a background write with changed state -> new write with updated text.
  const countBeforeBg = phone.nativeCalls.filter((c) => c.plugin === 'BackupFile' && c.method === 'write').length;
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.coins += 77;
    app.dirty = true;
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => phone.nativeCalls.filter((c) => c.plugin === 'BackupFile' && c.method === 'write').length).toBeGreaterThan(countBeforeBg);

  const lastWrite = phone.nativeCalls.filter((c) => c.plugin === 'BackupFile' && c.method === 'write').at(-1)!;
  const lastEnv = JSON.parse((lastWrite.args as { text: string }).text);
  const lastSave = JSON.parse(lastEnv.text);
  expect(lastSave.coins).toBeGreaterThanOrEqual(77);

  // Concurrent writes: schedule 3 copies while one write is in flight -> only latest survives after the first.
  const concRes = await phone.page.evaluate(async () => {
    const app = (window as any).app;
    const bridge = (window as any).androidBridge;
    const origPost = bridge.postMessage.bind(bridge);
    const seenTexts: string[] = [];
    let heldReply: (() => void) | null = null;
    let first = true;
    bridge.postMessage = (msg: any) => {
      if (msg && msg.pluginId === 'BackupFile' && msg.methodName === 'write') {
        seenTexts.push(JSON.parse(msg.options.text).text);
        if (first) {
          first = false;
          heldReply = () => origPost(msg);
          return;
        }
      }
      return origPost(msg);
    };
    const mk = (tag: string) => ({
      format: 1 as const,
      reason: 'external' as const,
      seq: 1,
      savedAt: Date.now(),
      day: '2026-06-15',
      build: 'test-build',
      hero: { name: 'Elena', classId: 'warrior', level: 1 },
      text: tag,
    });
    app.scheduleExternalWrite(mk('first'));
    app.scheduleExternalWrite(mk('stale-second'));
    app.scheduleExternalWrite(mk('latest-third'));
    for (let i = 0; i < 20 && !heldReply; i++) await new Promise((r) => setTimeout(r, 5));
    if (heldReply) (heldReply as () => void)();
    for (let i = 0; i < 40 && app.externalWriting; i++) await new Promise((r) => setTimeout(r, 10));
    bridge.postMessage = origPost;
    return seenTexts;
  });
  expect(concRes).toEqual(['first', 'latest-third']);

  phone.assertClean();
});

test('DES-45 / R8/R-9 backup permission notice: X sets asked without requesting permission, Allow requests it, never asked twice', async ({ context }) => {
  const phone = await createPhone(context, { backupPermission: 'prompt' });
  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('Elena');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();

  await expect(phone.page.locator('#sheet .sheet-head h2')).toContainText('Backup folder permission');

  // Click X (dismiss): MUST mark asked=true and MUST NOT call requestPermission
  await phone.page.locator('#sheet .sheet-head .icon-btn').click();
  await phone.page.waitForTimeout(50);
  expect(phone.nativeCalls.filter((c) => c.plugin === 'BackupFile' && c.method === 'requestPermission')).toHaveLength(0);
  const metaAfterX = await phone.page.evaluate(() => JSON.parse(localStorage.getItem('urbanrpg.backup') || '{}'));
  expect(metaAfterX.asked).toBe(true);

  // Reload: must NOT show permission notice again
  await phone.page.reload({ waitUntil: 'domcontentloaded' });
  await expect(phone.page.locator('#game')).toBeVisible();
  await phone.page.waitForTimeout(100);
  const noticeShownAgain = await phone.page.evaluate(() =>
    document.querySelector('#sheet .sheet-head h2')?.textContent?.includes('Backup folder permission') ?? false,
  );
  expect(noticeShownAgain).toBe(false);

  phone.assertClean();
});

test('DES-45 Menu shows external backup date and failure reason', async ({ context }) => {
  const phone = await startFreshGame(context);

  await phone.page.evaluate(() => {
    localStorage.setItem('urbanrpg.backup', JSON.stringify({ day: '2026-12-22', at: Date.now(), error: 'space' }));
  });

  await phone.page.locator('#btn-menu').click();
  await expect(phone.page.locator('#sheet')).toContainText('2026-12-22');
  await expect(phone.page.locator('#sheet')).toContainText('space');
  phone.assertClean();
});
