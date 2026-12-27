import { expect, test } from '@playwright/test';
import { createPhone } from './phone';

test('fails on out-of-allowlist network destination (INV-10)', async ({ context }) => {
  const phone = await createPhone(context);
  // Navigate directly to an out-of-allowlist host so the phone route (not only CSP) is proven to abort it
  await phone.page.goto('https://evil.example.com/telemetry').catch(() => {});

  expect(phone.badNetwork.length).toBeGreaterThan(0);
  expect(() => phone.assertClean({ consoleErrors: true, cspViolations: true })).toThrow(/badNetwork/);
});

test('fails on unexpected native call', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.goto('/');

  await phone.page.evaluate(async () => {
    try {
      await (window as any).Capacitor.nativePromise('SecretPlugin', 'stealData', {});
    } catch {
      /* rejected by bridge */
    }
  });

  expect(phone.badNative).toContain('SecretPlugin.stealData');
  expect(() => phone.assertClean()).toThrow(/badNative/);
});

test('fails on uncaught page exception', async ({ context }) => {
  const phone = await createPhone(context, { installClock: false });
  await phone.page.goto('/');

  await phone.page.evaluate(() => {
    setTimeout(() => {
      throw new Error('boom-pageerror');
    }, 0);
  });
  await phone.page.waitForTimeout(50);

  expect(phone.pageErrors.some((e) => e.includes('boom-pageerror'))).toBe(true);
  expect(() => phone.assertClean()).toThrow(/pageErrors/);
});

test('fails on console.error', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.goto('/');

  await phone.page.evaluate(() => {
    console.error('boom-console');
  });

  expect(phone.consoleErrors.some((e) => e.includes('boom-console'))).toBe(true);
  expect(() => phone.assertClean()).toThrow(/consoleErrors/);
});

test('fails on securitypolicyviolation', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.goto('/');

  await phone.page.evaluate(async () => {
    try {
      await fetch('https://blocked-by-csp.example.com/ping');
    } catch {
      /* expected */
    }
  });
  await phone.page.waitForTimeout(50);

  expect(phone.cspViolations.length).toBeGreaterThan(0);
  expect(() => phone.assertClean({ consoleErrors: true, badNetwork: true })).toThrow(/cspViolations/);
});

test('no coordinates sent to update domains (INV-12) and close without event preserves storage', async ({ context }) => {
  const phone = await createPhone(context);
  await phone.page.goto('/');

  await phone.page.locator('.name-input').fill('Marco');
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();

  // Send a distinctive coordinate
  await phone.sendPosition({ lat: 45.1234, lon: 9.5678, accuracy: 5 });
  await phone.page.clock.runFor(2000);

  // Check every request to github.com / sharpdressedviking.github.io has no coordinates
  const updateReqs = phone.externalRequests.filter(
    (r) => r.host === 'github.com' || r.host === 'sharpdressedviking.github.io',
  );
  for (const r of updateReqs) {
    const combined = `${r.url} ${r.postData ?? ''}`;
    expect(combined).not.toMatch(/45\.1234|9\.5678|lat=|lon=/i);
  }

  // Close WITHOUT firing visibilitychange / pagehide / beforeunload, then reopen
  await phone.page.evaluate(() => (window as any).app.flush(true));
  const savedBefore = await phone.page.evaluate(() => JSON.parse(localStorage.getItem('urbanrpg.save')!));
  expect(savedBefore?.player?.name).toBe('Marco');
  expect(savedBefore?.lastPos?.lat).toBeCloseTo(45.1234, 4);

  await phone.reopen();
  await expect(phone.page.locator('#game')).toBeVisible();
  const savedAfter = await phone.page.evaluate(() => JSON.parse(localStorage.getItem('urbanrpg.save')!));
  expect(savedAfter?.player?.name).toBe('Marco');
  expect(savedAfter?.lastPos?.lat).toBeCloseTo(45.1234, 4);
  expect(savedAfter?.lastPos?.lon).toBeCloseTo(9.5678, 4);

  phone.assertClean();
});
