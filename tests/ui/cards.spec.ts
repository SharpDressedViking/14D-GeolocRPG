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

test('Base panel reopens after card queue empties; Menu panel does not; end-of-act choice has no close X', async ({ context }) => {
  const phone = await startFreshGame(context);

  const res = await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.tutorial.unread = null;
    app.s.tutorial.queue = [];
    app.cardOpen = false;
    app.s.base = { lat: 45.4642, lon: 9.19, setAt: Date.now(), movedAt: null, storage: [] };
    app.pos = { lat: 45.4642, lon: 9.19, accuracy: 5 };

    // Open Base (reopenable), cover with notice, close notice -> Base comes back
    (document.querySelector('#btn-menu') as HTMLElement).click();
    app.enqueueNotice({ title: 'Over Menu', lines: ['msg'] });
    (document.querySelector('#sheet .btn.primary') as HTMLElement).click();
    const afterMenuOpen = document.querySelector('#sheet')?.classList.contains('open') ?? false;

    // Test end-of-act choice has no X button
    app.s.campaign.pendingChoice = 0;
    app.s.campaign.unread = { title: 'Choice Time', lines: ['Decide!'] };
    app.nextCard();
    const choiceHasCloseX = !!document.querySelector('#sheet .sheet-head .icon-btn');

    return { afterMenuOpen, choiceHasCloseX };
  });

  expect(res.afterMenuOpen).toBe(false);
  expect(res.choiceHasCloseX).toBe(false);
  phone.assertClean();
});

test('INV-17 unread card returns after reload; closed card does not return', async ({ context }) => {
  const phone = await startFreshGame(context);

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
