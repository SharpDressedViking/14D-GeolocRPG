import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { createPhone } from './phone';

const HERE = dirname(fileURLToPath(import.meta.url));
const V10_SAVE = readFileSync(join(HERE, '../saves/v10.json'), 'utf8');
const V11_SAVE = readFileSync(join(HERE, '../saves/v11.json'), 'utf8');

function makeHeroSave(name: string, level = 1): string {
  const obj = JSON.parse(V10_SAVE);
  obj.version = 11;
  obj.player.name = name;
  obj.player.level = level;
  obj.savedAt = new Date('2026-06-15T10:00:00+02:00').getTime();
  obj.battle = null;
  return JSON.stringify(obj);
}

function makeEnvelope(key: string, reason: string, seq: number, day: string, savedAt: number, name: string, level: number): { key: string; value: string } {
  const text = makeHeroSave(name, level);
  return {
    key,
    value: JSON.stringify({
      format: 1,
      reason,
      seq,
      savedAt,
      day,
      build: 'dev',
      hero: { name, classId: 'bard', level },
      text,
    }),
  };
}

function makeBattleSaveWithDifferentBuild(name: string): string {
  const obj = JSON.parse(V11_SAVE);
  obj.player.name = name;
  if (obj.battle) obj.battle.build = 'old-build-999';
  obj.savedAt = new Date('2026-06-15T10:00:00+02:00').getTime();
  return JSON.stringify(obj);
}

test('boot unreadable save shows recovery block with explanation, copies, file, text, and create button', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('urbanrpg.save', '{broken-json');
    }
  });
  await phone.page.goto('/');

  const block = phone.page.locator('.recovery-block');
  await expect(block).toBeVisible();
  await expect(block).toContainText(/could not be read/i);
  await expect(block).toContainText(/Internal copies/i);
  await expect(block).toContainText(/Unreadable save/i);
  await expect(block).toContainText(/contain your Base location/i);
  await expect(block.locator('input[type="file"]')).toBeVisible();
  await expect(block.locator('input[type="file"]')).not.toHaveAttribute('accept');
  await expect(block.locator('textarea')).toBeVisible();
  await expect(block.getByRole('button', { name: 'Create a character' })).toBeVisible();

  // Restore from pasted text
  await block.locator('textarea').fill(makeHeroSave('RestoredText', 7));
  await Promise.all([
    phone.page.waitForEvent('load'),
    block.getByRole('button', { name: 'Load' }).click(),
  ]);
  await expect(phone.page.locator('#hud')).toContainText('RestoredText');

  phone.assertClean();
});

test('boot newer save follows DES-32 updates table and Restart now does not touch urbanrpg.save (R4/R-12)', async ({ context }) => {
  const newerSave = JSON.stringify({
    version: 99,
    player: { id: 'p1', name: 'Future', classId: 'bard', level: 1, cur: { dignity: 10, caffeine: 10, patience: 10 } },
    coins: 0,
  });
  const phone = await createPhone(context, {
    nativeHandlers: {
      'CapacitorUpdater.list': () => ({ bundles: [{ id: 'bundle-42', version: 'def5678', status: 'success' }] }),
      'CapacitorUpdater.set': () => ({}),
    },
  });
  await phone.page.addInitScript((raw) => {
    localStorage.setItem('urbanrpg.save', raw);
  }, newerSave);
  await phone.page.goto('/');

  const block = phone.page.locator('.recovery-block');
  const updateBox = block.locator('.recovery-update');
  const statusEl = updateBox.locator('.recovery-update-status');
  await expect(block).toContainText(/newer version/i);
  await expect(block.getByRole('button', { name: 'Create a character' })).toBeVisible();

  // 1) idle: Check for updates button present; click triggers checking
  await expect(updateBox.getByRole('button', { name: 'Check for updates' })).toBeVisible();
  await expect(statusEl).toContainText(/Updates are checked automatically|Offline|Could not check/i);

  // Trigger all DES-32 states via the real update state object exposed on window.__appUpdate / module check:
  // Wait: verify via checking -> latest -> error -> downloading -> ready -> apk using the live UI update flow
  // We mock fetch for update.json and version.json and click the real "Check for updates" button!
  await phone.page.route('**/version.json*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ release: 10, web: 'abc1234', native: '1', save: 11 }),
    });
  });

  // 2) latest -> Menu text + Check for updates button
  await phone.page.route('**/update.json*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ release: 10, web: 'abc1234', native: '1', save: 11 }),
    });
  });
  await updateBox.getByRole('button', { name: 'Check for updates' }).click();
  await expect(statusEl).toContainText('Up to date');
  await expect(updateBox.getByRole('button', { name: 'Check for updates' })).toBeVisible();

  // 3) error (HTTP 503) -> Menu text + Check for updates button (no raw status code)
  await phone.page.route('**/update.json*', async (route) => {
    await route.fulfill({ status: 503, body: 'unavailable' });
  });
  await updateBox.getByRole('button', { name: 'Check for updates' }).click();
  await expect(statusEl).toContainText('Could not check for updates. Try again later.');
  await expect(statusEl).not.toContainText('503');
  await expect(updateBox.getByRole('button', { name: 'Check for updates' })).toBeVisible();

  // 4) checking -> no button while request is held open
  let releaseCheck!: () => void;
  const holdCheck = new Promise<void>((res) => { releaseCheck = res; });
  await phone.page.route('**/update.json*', async (route) => {
    await holdCheck;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ release: 11, web: 'def5678', native: '2', save: 12 }),
    });
  });
  await updateBox.getByRole('button', { name: 'Check for updates' }).click();
  await expect(statusEl).toContainText('Checking for updates…');
  await expect(updateBox.locator('button, a')).toHaveCount(0);
  releaseCheck();

  // 5) apk -> Menu text + link to APK (and no toast mentioning Menu)
  await expect(statusEl).toContainText('A new app (APK) is needed');
  const apkLink = updateBox.getByRole('link', { name: 'Download new app' });
  await expect(apkLink).toBeVisible();
  await expect(apkLink).toHaveAttribute('href', /urban-quest\.apk/);
  await expect(phone.page.locator('#toast')).not.toContainText('Menu');

  // 6) ready -> Restart now button, clicking it applies update WITHOUT changing urbanrpg.save
  await phone.page.route('**/update.json*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        release: 11,
        web: 'def5678',
        native: '1',
        save: 11,
        sha256: 'a'.repeat(64),
      }),
    });
  });
  // From apk state we go to a fresh page reload where Check for updates downloads/reuses bundle-42 -> ready
  await phone.page.goto('/');
  await phone.page.locator('.recovery-update').getByRole('button', { name: 'Check for updates' }).click();
  await expect(phone.page.locator('.recovery-update-status')).toContainText('Update ready');
  const restartBtn = phone.page.locator('.recovery-update').getByRole('button', { name: 'Restart now' });
  await expect(restartBtn).toBeVisible();
  const saveBeforeRestart = await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'));
  await restartBtn.click();
  await expect.poll(() => phone.nativeCalls.some((c) => c.plugin === 'CapacitorUpdater' && c.method === 'set')).toBe(true);
  expect(await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'))).toBe(saveBeforeRestart);

  phone.assertClean({ consoleErrors: true });
});

test('character creation shows recovery block with copies when present and loads pasted text (R4/R-5)', async ({ context }) => {
  const copy = makeEnvelope('urbanrpg.copy.day.2026-06-14', 'day', 1, '2026-06-14', new Date('2026-06-14T10:00:00+02:00').getTime(), 'CopyInCreate', 4);
  const phone = await createPhone(context);
  await phone.page.addInitScript(({ key, value }) => {
    if (!sessionStorage.getItem('seededCreate')) {
      sessionStorage.setItem('seededCreate', '1');
      localStorage.setItem(key, value);
    }
  }, copy);
  await phone.page.goto('/');
  await phone.page.locator('details.import summary').click();
  const block = phone.page.locator('details.import .recovery-block');
  await expect(block).toBeVisible();
  await expect(block).toContainText('Internal copies');
  await expect(block).toContainText('CopyInCreate');
  await expect(block).toContainText('Lv 4');
  await expect(block).toContainText('2026-06-14');
  await expect(block).toContainText('Daily copy');
  await expect(block.locator('input[type="file"]')).toBeVisible();
  await expect(block).toContainText(/contain your Base location/i);

  // Paste text in character creation loads that hero
  await block.locator('textarea').fill(makeHeroSave('PastedCreate', 6));
  await Promise.all([
    phone.page.waitForEvent('load'),
    block.getByRole('button', { name: 'Load' }).click(),
  ]);
  await expect(phone.page.locator('#hud')).toContainText('PastedCreate');

  phone.assertClean();
});

test('restoring a save with an unrecoverable battle warns about battleDropped (R2/R-12)', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.addInitScript(() => {
    if (!sessionStorage.getItem('seededDrop')) {
      sessionStorage.setItem('seededDrop', '1');
      localStorage.setItem('urbanrpg.save', '{broken');
    }
  });
  await phone.page.goto('/');
  const block = phone.page.locator('.recovery-block');
  await block.locator('textarea').fill(makeBattleSaveWithDifferentBuild('DroppedBattleHero'));
  await block.getByRole('button', { name: 'Load' }).click();

  const confirmBox = block.locator('.recovery-confirm');
  await expect(confirmBox).toBeVisible();
  await expect(confirmBox).toContainText('The saved battle could not be restored and will be cancelled.');
  await Promise.all([
    phone.page.waitForEvent('load'),
    confirmBox.getByRole('button', { name: 'Continue' }).click(),
  ]);
  await expect(phone.page.locator('#hud')).toContainText('DroppedBattleHero');

  phone.assertClean();
});

test('Menu -> Save shows copies, Export, Base warning, exact error messages, Restore second copy, cancel, and space failure (R4/R-5, R4/R-6)', async ({ context }) => {
  const copy1 = makeEnvelope('urbanrpg.copy.day.2026-06-14', 'day', 2, '2026-06-14', new Date('2026-06-14T10:00:00+02:00').getTime(), 'FirstCopy', 3);
  const copy2 = makeEnvelope('urbanrpg.copy.before.migration', 'migration', 1, '2026-06-13', new Date('2026-06-13T10:00:00+02:00').getTime(), 'SecondCopy', 5);
  const phone = await createPhone(context);
  await phone.page.addInitScript(({ c1, c2 }) => {
    if (!sessionStorage.getItem('seededMenu')) {
      sessionStorage.setItem('seededMenu', '1');
      localStorage.setItem('urbanrpg.backup', JSON.stringify({ day: '2026-06-14' }));
      localStorage.setItem(c1.key, c1.value);
      localStorage.setItem(c2.key, c2.value);
    }
  }, { c1: copy1, c2: copy2 });
  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('CurrentHero');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();

  await phone.page.locator('#btn-menu').click();
  const block = phone.page.locator('#sheet .recovery-block');
  await expect(block).toContainText('Last external backup: 2026-06-15.');
  await expect(block).toContainText(/contain your Base location/i);

  // Export produces non-empty JSON for CurrentHero
  await block.getByRole('button', { name: /Export/i }).click();
  const exported = await block.locator('textarea').first().inputValue();
  expect(JSON.parse(exported).player.name).toBe('CurrentHero');

  const originalSave = await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'));

  // 1) Corrupted JSON -> corrupted message, save unchanged
  await block.locator('input[type="file"]').setInputFiles({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{not-valid-json'),
  });
  await expect(block.locator('.recovery-msg')).toHaveText('File is corrupted and could not be read.');
  expect(await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'))).toBe(originalSave);

  // 2) Foreign JSON -> NOT a valid Urban Quest save (never "before the progress reset", R4/R-6)
  await block.locator('input[type="file"]').setInputFiles({
    name: 'foreign.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ hello: 'world' })),
  });
  await expect(block.locator('.recovery-msg')).toHaveText('This file is not a valid Urban Quest save.');
  expect(await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'))).toBe(originalSave);

  // 3) Truncated external backup envelope -> corrupted message (R4/R-6)
  await block.locator('input[type="file"]').setInputFiles({
    name: 'truncated-ext.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ format: 1, reason: 'external', seq: 1, savedAt: 1, day: '2026-06-14', build: 'dev', hero: null, text: '{"version":11,"play' })),
  });
  await expect(block.locator('.recovery-msg')).toHaveText('File is corrupted and could not be read.');
  expect(await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'))).toBe(originalSave);

  // 4) Save with version 11 missing coins -> corrupted message (R4/R-6)
  await block.locator('input[type="file"]').setInputFiles({
    name: 'no-coins.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ version: 11, player: { id: 'p1', name: 'X', classId: 'bard', level: 1 } })),
  });
  await expect(block.locator('.recovery-msg')).toHaveText('File is corrupted and could not be read.');
  expect(await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'))).toBe(originalSave);

  // 5) Newer version file -> newer message
  await block.locator('input[type="file"]').setInputFiles({
    name: 'newer.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ version: 99, player: { id: 'p1', name: 'Future', classId: 'bard', level: 1 }, coins: 0 })),
  });
  await expect(block.locator('.recovery-msg')).toHaveText('Save is from a newer version. Update the app to load it.');
  expect(await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'))).toBe(originalSave);

  // 6) Outdated version file (< MIN_SAVE_VERSION = 2) -> pre-reset message
  await block.locator('input[type="file"]').setInputFiles({
    name: 'old.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ version: 1, player: { id: 'p1', name: 'Old', classId: 'bard', level: 1 }, coins: 0 })),
  });
  await expect(block.locator('.recovery-msg')).toHaveText('This save is from before the progress reset. Start a new character.');
  expect(await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'))).toBe(originalSave);

  // 7) Oversized file (> 5 MB) -> too large message, save unchanged
  await block.locator('input[type="file"]').setInputFiles({
    name: 'huge.json',
    mimeType: 'application/json',
    buffer: Buffer.alloc(5 * 1024 * 1024 + 10, 'a'),
  });
  await expect(block.locator('.recovery-msg')).toHaveText('File is too large (max 5 MB).');
  expect(await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'))).toBe(originalSave);

  // 8) Restore from second internal copy shows confirm comparison (name, class, level, day), Cancel leaves save unchanged
  const copies = block.locator('.recovery-copy');
  await expect(copies).toHaveCount(2);
  await expect(copies.nth(0)).toContainText('FirstCopy');
  await expect(copies.nth(0)).toContainText('Daily copy');
  await expect(copies.nth(1)).toContainText('SecondCopy');
  await expect(copies.nth(1)).toContainText('Before update');

  await copies.nth(1).getByRole('button', { name: 'Restore' }).click();
  const confirmBox = block.locator('.recovery-confirm');
  await expect(confirmBox).toBeVisible();
  await expect(confirmBox).toContainText('CurrentHero');
  await expect(confirmBox).toContainText('Lv 1');
  await expect(confirmBox).toContainText('SecondCopy');
  await expect(confirmBox).toContainText('Lv 5');
  await confirmBox.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirmBox).toBeHidden();
  expect(await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'))).toBe(originalSave);

  // 9) Simulated replaceCurrent failure (storage full) -> space error, save unchanged
  await phone.page.evaluate(() => {
    const origSet = Storage.prototype.setItem;
    (window as any).__origSetRec = origSet;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k.startsWith('urbanrpg.copy.before.import') || k === 'urbanrpg.save') {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      }
      return origSet.call(this, k, v);
    };
  });
  await block.locator('input[type="file"]').setInputFiles({
    name: 'backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(makeHeroSave('FileHero', 9)),
  });
  await expect(confirmBox).toBeVisible();
  await confirmBox.getByRole('button', { name: 'Confirm replace' }).click();
  await expect(block.locator('.recovery-msg')).toContainText(/Not enough space/i);
  expect(await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'))).toBe(originalSave);

  // 10) Restore storage -> clicking Restore on the SECOND copy restores SecondCopy (not FirstCopy!)
  await phone.page.evaluate(() => {
    Storage.prototype.setItem = (window as any).__origSetRec;
  });
  await copies.nth(1).getByRole('button', { name: 'Restore' }).click();
  await Promise.all([
    phone.page.waitForEvent('load'),
    confirmBox.getByRole('button', { name: 'Confirm replace' }).click(),
  ]);
  await expect(phone.page.locator('#hud')).toContainText('SecondCopy');

  phone.assertClean();
});
