import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { createPhone } from './phone';

const HERE = dirname(fileURLToPath(import.meta.url));
const V10_SAVE = readFileSync(join(HERE, '../saves/v10.json'), 'utf8');

function makeHeroSave(name: string, level = 1): string {
  const obj = JSON.parse(V10_SAVE);
  obj.version = 11;
  obj.player.name = name;
  obj.player.level = level;
  obj.savedAt = new Date('2026-06-15T10:00:00+02:00').getTime();
  obj.battle = null;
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

test('boot newer save shows Check for updates button', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.addInitScript(() => {
    localStorage.setItem('urbanrpg.save', JSON.stringify({ version: 99, player: { id: 'p1', name: 'Future', classId: 'bard', level: 1, cur: { dignity: 10, caffeine: 10, patience: 10 } }, coins: 0 }));
  });
  await phone.page.goto('/');

  const block = phone.page.locator('.recovery-block');
  await expect(block).toContainText(/newer version/i);
  await expect(block.getByRole('button', { name: 'Check for updates' })).toBeVisible();
  await expect(block.getByRole('button', { name: 'Create a character' })).toBeVisible();

  phone.assertClean();
});

test('character creation shows recovery block inside Import details (copies only if present)', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.goto('/');
  await phone.page.locator('details.import summary').click();
  const block = phone.page.locator('details.import .recovery-block');
  await expect(block).toBeVisible();
  await expect(block).not.toContainText('Internal copies');
  await expect(block.locator('input[type="file"]')).toBeVisible();
  await expect(block).toContainText(/contain your Base location/i);

  phone.assertClean();
});

test('Menu -> Save shows external backup date, Base location warning, file/text restore, confirm compare, cancel, error cases, and space failure', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.addInitScript(() => {
    if (!sessionStorage.getItem('seededMenu')) {
      sessionStorage.setItem('seededMenu', '1');
      localStorage.setItem('urbanrpg.backup', JSON.stringify({ day: '2026-06-14' }));
    }
  });
  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill('CurrentHero');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();

  await phone.page.locator('#btn-menu').click();
  const block = phone.page.locator('#sheet .recovery-block');
  await expect(block).toContainText('Last external backup: 2026-06-15.');
  await expect(block).toContainText(/contain your Base location/i);

  const originalSave = await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'));

  // 1) Corrupted file -> specific message, save unchanged
  await block.locator('input[type="file"]').setInputFiles({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{not-valid-json'),
  });
  await expect(block.locator('.recovery-msg')).toContainText(/corrupted/i);
  expect(await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'))).toBe(originalSave);

  // 2) Foreign JSON file -> specific message, save unchanged
  await block.locator('input[type="file"]').setInputFiles({
    name: 'foreign.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ hello: 'world' })),
  });
  await expect(block.locator('.recovery-msg')).toContainText(/not a valid Urban Quest save|before the progress reset/i);
  expect(await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'))).toBe(originalSave);

  // 3) Oversized file (> 5 MB) -> specific message, save unchanged
  await block.locator('input[type="file"]').setInputFiles({
    name: 'huge.json',
    mimeType: 'application/json',
    buffer: Buffer.alloc(5 * 1024 * 1024 + 10, 'a'),
  });
  await expect(block.locator('.recovery-msg')).toContainText(/too large/i);
  expect(await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'))).toBe(originalSave);

  // 4) Valid file -> shows comparison confirm -> Cancel leaves save unchanged
  const incomingSave = makeHeroSave('FileHero', 9);
  await block.locator('input[type="file"]').setInputFiles({
    name: 'backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(incomingSave),
  });
  const confirmBox = block.locator('.recovery-confirm');
  await expect(confirmBox).toBeVisible();
  await expect(confirmBox).toContainText('CurrentHero');
  await expect(confirmBox).toContainText('FileHero');
  await confirmBox.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirmBox).toBeHidden();
  expect(await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'))).toBe(originalSave);

  // 5) Simulated replaceCurrent failure (storage full) -> space error, save unchanged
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
    buffer: Buffer.from(incomingSave),
  });
  await expect(confirmBox).toBeVisible();
  await confirmBox.getByRole('button', { name: 'Confirm replace' }).click();
  await expect(block.locator('.recovery-msg')).toContainText(/Not enough space/i);
  expect(await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'))).toBe(originalSave);

  // Restore storage -> Confirm replace succeeds and reloads
  await phone.page.evaluate(() => {
    Storage.prototype.setItem = (window as any).__origSetRec;
  });
  await block.locator('input[type="file"]').setInputFiles({
    name: 'backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(incomingSave),
  });
  await Promise.all([
    phone.page.waitForEvent('load'),
    confirmBox.getByRole('button', { name: 'Confirm replace' }).click(),
  ]);
  await expect(phone.page.locator('#hud')).toContainText('FileHero');

  phone.assertClean();
});
