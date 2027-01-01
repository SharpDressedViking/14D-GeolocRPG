import { expect, test } from '@playwright/test';
import { createPhone } from './phone';

interface SimulatedVersionRow {
  label: string;
  android: string | null;
  chrome: string | null;
  isApp: boolean;
  expectPage: boolean;
  expectedApp: 'Google Chrome' | 'Android System WebView' | null;
}

const ROWS: SimulatedVersionRow[] = [
  { label: 'Android 8.1.0 / Chrome 58 / UrbanQuest -> page (Google Chrome)', android: '8.1.0', chrome: '58.0.3029.83', isApp: true, expectPage: true, expectedApp: 'Google Chrome' },
  { label: 'Android 9 / Chrome 74 / UrbanQuest -> page (Google Chrome)', android: '9', chrome: '74.0.3729.157', isApp: true, expectPage: true, expectedApp: 'Google Chrome' },
  { label: 'Android 10 / Chrome 74 / UrbanQuest -> page (Android System WebView)', android: '10', chrome: '74.0.3729.157', isApp: true, expectPage: true, expectedApp: 'Android System WebView' },
  { label: 'Android 14 / Chrome 86 / UrbanQuest -> page (Android System WebView)', android: '14', chrome: '86.0.4240.198', isApp: true, expectPage: true, expectedApp: 'Android System WebView' },
  { label: 'no Android / Chrome 86 / UrbanQuest -> page (Android System WebView)', android: null, chrome: '86.0.4240.198', isApp: true, expectPage: true, expectedApp: 'Android System WebView' },
  { label: 'Android 10 / Chrome 87 / UrbanQuest -> game', android: '10', chrome: '87.0.4280.0', isApp: true, expectPage: false, expectedApp: null },
  { label: 'Android 9 / Chrome 138 / UrbanQuest -> game', android: '9', chrome: '138.0.0.0', isApp: true, expectPage: false, expectedApp: null },
  { label: 'Android 10 / no Chrome / UrbanQuest -> game', android: '10', chrome: null, isApp: true, expectPage: false, expectedApp: null },
  { label: 'Android 10 / Chrome 74 / no UrbanQuest -> game', android: '10', chrome: '74.0.3729.157', isApp: false, expectPage: false, expectedApp: null },
];

function buildUserAgent(row: SimulatedVersionRow): string {
  const androidPart = row.android ? `Linux; Android ${row.android}; Pixel 4` : 'Linux; X11';
  const chromePart = row.chrome ? ` Chrome/${row.chrome}` : '';
  const appPart = row.isApp ? ' UrbanQuest' : '';
  return `Mozilla/5.0 (${androidPart}) AppleWebKit/537.36 (KHTML, like Gecko)${chromePart} Mobile Safari/537.36${appPart}`;
}

let savedStorage: Record<string, string> | null = null;

test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 412, height: 915 },
    hasTouch: true,
    locale: 'en-US',
    timezoneId: 'Europe/Rome',
    serviceWorkers: 'block',
  });
  try {
    const phone = await createPhone(context, { autoAssert: false });
    await phone.page.goto('/');
    await phone.page.locator('.name-input').fill('OldTester');
    await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
    await expect(phone.page.locator('#game')).toBeVisible();
    savedStorage = await phone.page.evaluate(() => {
      const out: Record<string, string> = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)!;
        out[k] = localStorage.getItem(k) ?? '';
      }
      return out;
    });
    expect(savedStorage['urbanrpg.save']).toBeTruthy();
  } finally {
    await context.close();
  }
});

for (const row of ROWS) {
  test(`DES-86 simulated: ${row.label}`, async ({ browser }) => {
    const ua = buildUserAgent(row);
    const context = await browser.newContext({
      viewport: { width: 412, height: 915 },
      hasTouch: true,
      locale: 'en-US',
      timezoneId: 'Europe/Rome',
      serviceWorkers: 'block',
      userAgent: ua,
    });
    try {
      const initialStorage = savedStorage!;
      await context.addInitScript((entries) => {
        for (const [k, v] of Object.entries(entries)) {
          localStorage.setItem(k, v);
        }
      }, initialStorage);

      const phone = await createPhone(context);
      await phone.page.goto('/');
      await phone.page.clock.runFor(20_000);

      if (row.expectPage) {
        const expectedIt = `Il gioco non può partire. L'app di Android che lo mostra è troppo vecchia. Apri il Play Store, cerca ${row.expectedApp} e tocca Aggiorna. Poi riapri Urban Quest. La tua partita non è stata toccata.`;
        const expectedEn = `The game can't start. The Android app that displays it is too old. Open the Play Store, search for ${row.expectedApp} and tap Update. Then open Urban Quest again. Your saved game has not been touched.`;

        const overlay = phone.page.locator('#old-webview');
        await expect(overlay).toBeVisible();
        const paragraphs = overlay.locator('p');
        await expect(paragraphs).toHaveCount(2);
        await expect(paragraphs.nth(0)).toHaveText(expectedIt);
        await expect(paragraphs.nth(1)).toHaveText(expectedEn);
        await expect(overlay.locator('button, a')).toHaveCount(0);

        const storageNow = await phone.page.evaluate(() => {
          const out: Record<string, string> = {};
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i)!;
            out[k] = localStorage.getItem(k) ?? '';
          }
          return out;
        });
        expect(storageNow).toEqual(initialStorage);

        expect(phone.externalRequests).toEqual([]);
        expect(phone.nativeCalls.some((c) => c.plugin === 'CapacitorUpdater' && c.method === 'notifyAppReady')).toBe(false);
        expect(await phone.page.locator('#create').innerHTML()).toBe('');
        await expect(phone.page.locator('#game')).toBeHidden();
        phone.assertClean();
      } else {
        await expect(phone.page.locator('#old-webview')).toBeHidden();
        await expect(phone.page.locator('#game')).toBeVisible();
        expect(phone.nativeCalls.some((c) => c.plugin === 'CapacitorUpdater' && c.method === 'notifyAppReady')).toBe(true);
        phone.assertClean();
      }
    } finally {
      await context.close();
    }
  });
}
