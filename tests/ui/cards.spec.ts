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

test('DES-43 cards open in strict order: notice -> reward -> story -> tutorial', async ({ context }) => {
  const phone = await startFreshGame(context);

  const order = await phone.page.evaluate(() => {
    const app = (window as any).app;
    // Clear initial tutorial card so we control the test cleanly
    app.s.tutorial.unread = null;
    app.s.tutorial.queue = [];
    app.cardOpen = false;
    document.querySelector('#sheet')?.classList.remove('open');
    document.querySelector('#sheet')?.replaceChildren();

    // Queue all 4 card types at once
    app.s.tutorial.unread = { title: 'Tutorial Card', text: 'Guide text' };
    app.s.campaign.unread = { title: 'Story Card', lines: ['Story line'], note: true };
    app.s.rewardCards = [{ icon: '📜', title: 'Test Quest', headline: 'Done', coins: 10, xp: 20, levelUps: [] }];
    app.notices.push({ title: 'Notice Card', lines: ['Notice line'] });

    const seen: string[] = [];
    const readTitle = () => document.querySelector('#sheet .sheet-head h2')?.textContent ?? '';
    const clickPrimary = () => (document.querySelector('#sheet .btn.primary') as HTMLElement | null)?.click();

    app.nextCard();
    seen.push(readTitle()); // 1. Notice
    clickPrimary();
    seen.push(readTitle()); // 2. Reward
    clickPrimary();
    seen.push(readTitle()); // 3. Story
    clickPrimary();
    seen.push(readTitle()); // 4. Tutorial
    clickPrimary();
    seen.push(document.querySelector('#sheet')?.classList.contains('open') ? 'open' : 'closed');
    return seen;
  });

  expect(order[0]).toContain('Notice Card');
  expect(order[1]).toMatch(/complete/i);
  expect(order[2]).toContain('Story Card');
  expect(order[3]).toContain('Tutorial Card');
  expect(order[4]).toBe('closed');
  phone.assertClean();
});

test('Base and Place panels reopen after card queue empties; Menu panel does not; end-of-act choice has no close X', async ({ context }) => {
  const phone = await startFreshGame(context);

  const res = await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.tutorial.unread = null;
    app.s.tutorial.queue = [];
    app.cardOpen = false;
    document.querySelector('#sheet')?.classList.remove('open');
    document.querySelector('#sheet')?.replaceChildren();
    app.s.base = { lat: 45.4642, lon: 9.19, setAt: Date.now(), movedAt: null, storage: [] };
    app.pos = { lat: 45.4642, lon: 9.19, accuracy: 5 };

    // 1. Base (reopenable) covered by notice -> returns when queue empties
    const baseMarker = document.querySelector('.poi-base') as HTMLElement | null;
    if (baseMarker) {
      baseMarker.click();
    } else {
      app.renderBase();
      (document.querySelector('.poi-base') as HTMLElement).click();
    }
    const baseBeforeTitle = document.querySelector('#sheet .sheet-head h2')?.textContent ?? '';
    app.enqueueNotice({ title: 'Over Base', lines: ['msg'] });
    const overBaseTitle = document.querySelector('#sheet .sheet-head h2')?.textContent ?? '';
    (document.querySelector('#sheet .btn.primary') as HTMLElement).click();
    const afterBaseTitle = document.querySelector('#sheet .sheet-head h2')?.textContent ?? '';
    const afterBaseOpen = document.querySelector('#sheet')?.classList.contains('open') ?? false;
    (document.querySelector('#sheet .sheet-head .icon-btn') as HTMLElement | null)?.click();

    // 2. Place (reopenable) covered by notice -> returns when queue empties
    const poi = { id: 'p-reopen', type: 'tavern', name: 'Test Tavern', lat: 45.4642, lon: 9.19 };
    app.pois = [poi];
    app.inRange = new Set([poi.id]);
    app.renderHud();
    const placeChip = document.querySelector('#nearby .chip:not(.chip-story)') as HTMLElement;
    placeChip.click();
    const placeBeforeTitle = document.querySelector('#sheet .sheet-head h2')?.textContent ?? '';
    app.enqueueNotice({ title: 'Over Place', lines: ['msg'] });
    const overPlaceTitle = document.querySelector('#sheet .sheet-head h2')?.textContent ?? '';
    (document.querySelector('#sheet .btn.primary') as HTMLElement).click();
    const afterPlaceTitle = document.querySelector('#sheet .sheet-head h2')?.textContent ?? '';
    const afterPlaceOpen = document.querySelector('#sheet')?.classList.contains('open') ?? false;
    (document.querySelector('#sheet .sheet-head .icon-btn') as HTMLElement | null)?.click();

    // 3. Menu (NOT reopenable) covered by notice -> stays closed when queue empties
    (document.querySelector('#btn-menu') as HTMLElement).click();
    app.enqueueNotice({ title: 'Over Menu', lines: ['msg'] });
    (document.querySelector('#sheet .btn.primary') as HTMLElement).click();
    const afterMenuOpen = document.querySelector('#sheet')?.classList.contains('open') ?? false;

    // 4. End-of-act choice has no X button
    app.s.campaign.pendingChoice = 0;
    app.s.campaign.unread = { title: 'Choice Time', lines: ['Decide!'] };
    app.nextCard();
    const choiceHasCloseX = !!document.querySelector('#sheet .sheet-head .icon-btn');

    return {
      baseBeforeTitle,
      overBaseTitle,
      afterBaseTitle,
      afterBaseOpen,
      placeBeforeTitle,
      overPlaceTitle,
      afterPlaceTitle,
      afterPlaceOpen,
      afterMenuOpen,
      choiceHasCloseX,
    };
  });

  expect(res.baseBeforeTitle).toContain('Base');
  expect(res.overBaseTitle).toContain('Over Base');
  expect(res.afterBaseOpen).toBe(true);
  expect(res.afterBaseTitle).toContain('Base');

  expect(res.placeBeforeTitle).toContain('Test Tavern');
  expect(res.overPlaceTitle).toContain('Over Place');
  expect(res.afterPlaceOpen).toBe(true);
  expect(res.afterPlaceTitle).toContain('Test Tavern');

  expect(res.afterMenuOpen).toBe(false);
  expect(res.choiceHasCloseX).toBe(false);
  phone.assertClean();
});

test('R8/R-10 HUD story chip routes through App.nextCard so queued cards still open', async ({ context }) => {
  const phone = await startFreshGame(context);

  const res = await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.tutorial.done = true;
    app.s.tutorial.unread = { title: 'Queued Guide', text: 'Next after story' };
    app.s.tutorial.queue = [];
    app.s.campaign.unread = { title: 'HUD Story', lines: ['Line 1'], note: true };
    app.cardOpen = false;
    document.querySelector('#sheet')?.classList.remove('open');
    document.querySelector('#sheet')?.replaceChildren();

    app.renderHud();
    const chip = document.querySelector('#nearby .chip-story') as HTMLElement | null;
    if (!chip) return { foundChip: false, firstTitle: '', secondTitle: '', thirdOpen: false };
    chip.click();
    const firstTitle = document.querySelector('#sheet .sheet-head h2')?.textContent ?? '';
    (document.querySelector('#sheet .btn.primary') as HTMLElement | null)?.click();
    const secondTitle = document.querySelector('#sheet .sheet-head h2')?.textContent ?? '';
    (document.querySelector('#sheet .btn.primary') as HTMLElement | null)?.click();
    const thirdOpen = document.querySelector('#sheet')?.classList.contains('open') ?? false;
    return { foundChip: true, firstTitle, secondTitle, thirdOpen };
  });

  expect(res.foundChip).toBe(true);
  expect(res.firstTitle).toContain('HUD Story');
  expect(res.secondTitle).toContain('Queued Guide');
  expect(res.thirdOpen).toBe(false);
  phone.assertClean();
});

test('R8/R-1 debug teleport next to spawn does not cover an arrival reading card', async ({ context }) => {
  const phone = await startFreshGame(context);

  const res = await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.settings.debug = true;
    app.s.tutorial.done = true;
    app.s.tutorial.unread = null;
    app.s.tutorial.queue = [];
    app.cardOpen = false;
    document.querySelector('#sheet')?.classList.remove('open');
    document.querySelector('#sheet')?.replaceChildren();

    const spLat = 45.468;
    const spLon = 9.194;
    app.pos = { lat: 45.4642, lon: 9.19, accuracy: 5 };

    // A tavern at the spawn destination with a ready delivery quest so teleporting triggers a reward card.
    const poi = { id: 'p-deliver', type: 'tavern', name: 'Arrival Tavern', lat: spLat, lon: spLon };
    app.pois = [poi];
    app.s.quests = [{
      id: 'q-deliv',
      kind: 'delivery',
      title: 'Urgent Parcel',
      text: 'Bring it over.',
      pickupPoi: poi,
      dropPoi: poi,
      pickedUp: true,
      done: false,
      rewardCoins: 25,
      rewardXp: 30,
      acceptedAt: Date.now(),
    }];
    app.s.spawns = [{
      id: 'sp-far',
      lat: spLat,
      lon: spLon,
      enemies: [{ id: 'pigeon', level: 1 }],
      expires: Date.now() + 600_000,
    }];
    app.renderSpawns();

    // Tap the spawn marker on the map to open its info sheet, then click Teleport next to it.
    (document.querySelector('.spawn-marker') as HTMLElement).click();
    const tpBtn = [...document.querySelectorAll('#sheet button')].find((b) => b.textContent?.includes('Teleport next to it')) as HTMLElement | undefined;
    if (!tpBtn) return { foundTp: false, title: '', hasFightBtn: false };
    tpBtn.click();

    const title = document.querySelector('#sheet .sheet-head h2')?.textContent ?? '';
    const hasFightBtn = [...document.querySelectorAll('#sheet button')].some((b) => b.textContent?.includes('Fight'));
    return { foundTp: true, title, hasFightBtn };
  });

  expect(res.foundTp).toBe(true);
  expect(res.title).toMatch(/complete/i);
  expect(res.hasFightBtn).toBe(false);
  phone.assertClean();
});

test('INV-17 unread card returns after reload; closed reward and tutorial cards do not return', async ({ context }) => {
  const phone = await startFreshGame(context);

  // Reward card left open across reload must return; once collected it must not return.
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.tutorial.unread = null;
    app.s.tutorial.queue = [];
    app.s.rewardCards = [{ icon: '📜', title: 'Keep Me', headline: 'Pending reward', coins: 15, xp: 25, levelUps: [] }];
    app.cardOpen = false;
    document.querySelector('#sheet')?.classList.remove('open');
    document.querySelector('#sheet')?.replaceChildren();
    app.nextCard();
    app.flush(true);
  });

  await phone.page.reload({ waitUntil: 'domcontentloaded' });
  await expect(phone.page.locator('#sheet .sheet-head h2')).toContainText(/complete/i);
  await expect(phone.page.locator('#sheet')).toContainText('Keep Me');

  await phone.page.locator('#sheet .btn.primary').click();
  await phone.page.evaluate(() => (window as any).app.flush(true));
  await phone.page.reload({ waitUntil: 'domcontentloaded' });
  await expect(phone.page.locator('#sheet')).not.toHaveClass(/open/);

  // Tutorial card left open across reload must return; once closed it must not return.
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.tutorial.unread = { title: 'Stay Until Read', text: 'Important' };
    app.s.tutorial.queue = [];
    app.flush(true);
  });

  await phone.page.reload({ waitUntil: 'domcontentloaded' });
  await expect(phone.page.locator('#sheet .sheet-head h2')).toContainText('Stay Until Read');

  // Close with button and flush
  await phone.page.locator('#sheet .btn.primary').click();
  await phone.page.evaluate(() => (window as any).app.flush(true));

  await phone.page.reload({ waitUntil: 'domcontentloaded' });
  await expect(phone.page.locator('#sheet')).not.toHaveClass(/open/);
  phone.assertClean();
});
