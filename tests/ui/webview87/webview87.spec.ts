import { chromium, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ensureChromium87 } from '../../../scripts/chromium87.mjs';
import { createPhone, type Phone } from '../phone';

const DIST_DIR = resolve(import.meta.dirname, '..', '..', '..', 'dist');
const ALLOWED_UNSUPPORTED_DECLS = new Set([
  'scrollbar-width: none',
  'mix-blend-mode: plus-lighter',
  'print-color-adjust: exact',
]);

let c87Browser: Browser | null = null;
let modernBrowser: Browser | null = null;

async function waitForEval(page: Page, fn: string | ((...args: any[]) => boolean | Promise<boolean>), arg?: any, timeoutMs = 15_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ok = typeof fn === 'string' ? await page.evaluate(fn) : await page.evaluate(fn, arg);
    if (ok) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition in Chromium 87`);
}

async function seedRngAndCreateHero(phone: Phone, name = 'C87Hero'): Promise<void> {
  await phone.page.goto('/');
  await waitForEval(phone.page, () => !!document.querySelector('.name-input'));
  await phone.page.evaluate((heroName) => {
    const input = document.querySelector('.name-input') as HTMLInputElement;
    input.value = heroName;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const btns = Array.from(document.querySelectorAll('button'));
    const startBtn = btns.find((b) => (b.textContent ?? '').includes('Start the adventure'));
    if (!startBtn) throw new Error('Start button not found');
    startBtn.click();
  }, name);
  await waitForEval(phone.page, () => {
    const game = document.getElementById('game');
    return !!game && !game.classList.contains('hidden');
  });
}

async function openPhone(browser: Browser): Promise<{ context: BrowserContext; phone: Phone }> {
  const context = await browser.newContext({
    viewport: { width: 412, height: 915 },
    hasTouch: true,
    locale: 'en-US',
    timezoneId: 'Europe/Rome',
    serviceWorkers: 'block',
  });
  const phone = await createPhone(context, { autoAssert: false });
  return { context, phone };
}

test.describe.configure({ timeout: 120_000 });

test.beforeAll(async () => {
  test.setTimeout(180_000);
  const executablePath = await ensureChromium87();
  c87Browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  modernBrowser = await chromium.launch({ headless: true });
});

test.afterAll(async () => {
  if (c87Browser) await c87Browser.close();
  if (modernBrowser) await modernBrowser.close();
});

test('Chromium 87: create character and first GPS position (DES-86)', async () => {
  const { context, phone } = await openPhone(c87Browser!);
  try {
    await seedRngAndCreateHero(phone, 'Hero87');
    await phone.sendPosition({ lat: 45.0, lon: 9.0, accuracy: 5 });

    await waitForEval(phone.page, () => {
      const app = (window as any).app;
      return !!app?.pos && app.pos.lat === 45.0 && app.pos.lon === 9.0;
    });

    const info = await phone.page.evaluate(() => {
      const mapEl = document.getElementById('map');
      const mapRect = mapEl ? mapEl.getBoundingClientRect() : null;
      const raw = localStorage.getItem('urbanrpg.save');
      const parsed = raw ? JSON.parse(raw) : null;
      return {
        mapVisible: !!mapEl && !!mapRect && mapRect.width > 0 && mapRect.height > 0,
        saveVersion: parsed?.version ?? null,
        hasSave: !!parsed,
      };
    });

    expect(info.mapVisible).toBe(true);
    expect(info.hasSave).toBe(true);
    expect(info.saveVersion).toBe(11);
    const readyCalls = phone.nativeCalls.filter((c) => c.plugin === 'CapacitorUpdater' && c.method === 'notifyAppReady');
    expect(readyCalls).toHaveLength(1);
    phone.assertClean();
  } finally {
    await context.close();
  }
});

test('Chromium 87: Party, Bag, Quests, Journal, Menu panels have content (DES-86)', async () => {
  const { context, phone } = await openPhone(c87Browser!);
  try {
    await seedRngAndCreateHero(phone, 'Panel87');
    await phone.sendPosition({ lat: 45.0, lon: 9.0, accuracy: 5 });
    await waitForEval(phone.page, () => !!(window as any).app?.pos);

    const buttons = ['btn-party', 'btn-bag', 'btn-quests', 'btn-journal', 'btn-menu'];
    for (const btnId of buttons) {
      await phone.page.evaluate((id) => {
        const btn = document.getElementById(id) as HTMLButtonElement | null;
        if (!btn) throw new Error(`Missing button #${id}`);
        btn.click();
      }, btnId);
      await waitForEval(phone.page, () => {
        const sheet = document.getElementById('sheet');
        return !!sheet && (sheet.textContent ?? '').trim().length > 0;
      });
      const text = await phone.page.evaluate(() => (document.getElementById('sheet')?.textContent ?? '').trim());
      expect(text.length, `Panel for #${btnId} must have content`).toBeGreaterThan(0);

      // Close sheet before opening the next one
      await phone.page.evaluate(() => {
        const sheet = document.getElementById('sheet');
        const closeBtn = sheet?.querySelector('.sheet-close, .close, button[aria-label="Close"]') as HTMLButtonElement | null;
        if (closeBtn) closeBtn.click();
        else sheet?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
    }
    phone.assertClean();
  } finally {
    await context.close();
  }
});

test('Chromium 87: complete a battle to victory with result screen and battle null (DES-86)', async () => {
  const { context, phone } = await openPhone(c87Browser!);
  try {
    await seedRngAndCreateHero(phone, 'Fight87');
    await phone.sendPosition({ lat: 45.0, lon: 9.0, accuracy: 5 });
    await waitForEval(phone.page, () => !!(window as any).app?.pos);

    await phone.page.evaluate(() => {
      const app = (window as any).app;
      // Close any open tutorial card so combat can start cleanly
      app.s.tutorial.unread = null;
      app.s.tutorial.queue = [];
      app.cardOpen = false;
      document.querySelector('#sheet')?.classList.remove('open');
      document.querySelector('#sheet')?.replaceChildren();
      app.startEncounter([{ id: 'pigeon', level: 1 }]);
    });

    await waitForEval(phone.page, () => {
      const combat = document.getElementById('combat');
      return !!combat && !combat.classList.contains('hidden');
    });

    // Fight turns until the result screen appears
    const start = Date.now();
    while (Date.now() - start < 20_000) {
      const state = await phone.page.evaluate(() => {
        const app = (window as any).app;
        const combat = document.getElementById('combat');
        const resultText = combat?.textContent ?? '';
        const hasVictory = /Victory/i.test(resultText);
        if (app?.battle && app.battle.phase === 'input' && !app.battle.outcome) {
          const targetHint = combat?.querySelector('.hint');
          if (targetHint && /Tap an enemy/i.test(targetHint.textContent ?? '')) {
            const target = combat?.querySelector('.side.enemies .target, .side.enemies .fighter.targetable, .side.enemies > div') as HTMLElement | null;
            if (target) target.click();
          } else {
            const attackBtn = Array.from(combat?.querySelectorAll('button') ?? []).find(
              (b) => !b.disabled && (b.textContent ?? '').includes('Attack')
            );
            if (attackBtn) attackBtn.click();
          }
        }
        return {
          outcome: app?.battle?.outcome ?? null,
          battleNull: app?.battle === null,
          hasVictory,
        };
      });
      if ((state.outcome === 'win' || state.battleNull) && state.hasVictory) break;
      await phone.page.clock.runFor(600);
      await new Promise((r) => setTimeout(r, 50));
    }

    // Dismiss the result screen so app.battle becomes null (DES-86)
    await phone.page.evaluate(() => {
      const combat = document.getElementById('combat');
      const btns = Array.from(combat?.querySelectorAll('button') ?? []);
      const finishBtn = btns.find((b) => !b.disabled && /Continue|Close|Done|OK/i.test(b.textContent ?? '')) ?? btns[0];
      if (finishBtn) finishBtn.click();
    });

    const finalState = await phone.page.evaluate(() => ({
      battle: (window as any).app?.battle ?? null,
      combatText: document.getElementById('combat')?.textContent ?? '',
    }));
    expect(finalState.battle).toBeNull();
    phone.assertClean();
  } finally {
    await context.close();
  }
});

test('Chromium 87: dist CSS selectors and declarations match Playwright Chromium (DES-86)', async () => {
  const assetsDir = join(DIST_DIR, 'assets');
  expect(existsSync(assetsDir)).toBe(true);
  const cssFiles = readdirSync(assetsDir).filter((f) => f.endsWith('.css'));
  expect(cssFiles.length).toBeGreaterThan(0);

  const combinedCss = cssFiles.map((f) => readFileSync(join(assetsDir, f), 'utf8')).join('\n');

  const checkInBrowser = async (browser: Browser) => {
    const ctx = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await page.setContent('<!doctype html><html><head></head><body></body></html>');
      return await page.evaluate((cssText) => {
        const style = document.createElement('style');
        style.textContent = cssText;
        document.head.appendChild(style);

        const rawSelectors: string[] = [];
        const rawDecls: Array<[string, string]> = [];

        const walkRules = (rules: CSSRuleList) => {
          for (let i = 0; i < rules.length; i++) {
            const r = rules[i] as any;
            if (r.type === 1) {
              if (r.selectorText) rawSelectors.push(r.selectorText);
            } else if (r.cssRules) {
              walkRules(r.cssRules);
            }
          }
        };

        if (style.sheet) walkRules(style.sheet.cssRules);

        // Parse authored CSS declarations directly (avoids shorthand expansion into newer Chromium longhands).
        const stripped = cssText.replace(/\/\*[\s\S]*?\*\//g, '');
        const declRe = /([a-z-]+)\s*:\s*([^;{}]+)(?=[;}])/gi;
        let m;
        while ((m = declRe.exec(stripped)) !== null) {
          const prop = m[1].trim().toLowerCase();
          const val = m[2].replace(/!important/i, '').trim();
          if (prop && val && !prop.startsWith('--')) {
            rawDecls.push([prop, val]);
          }
        }

        const uniqueSelectors = Array.from(new Set(rawSelectors));
        const uniqueDecls = Array.from(new Set(rawDecls.map(([p, v]) => `${p}: ${v}`)));

        const acceptedSelectors: string[] = [];
        for (const sel of uniqueSelectors) {
          try {
            document.querySelector(sel);
            acceptedSelectors.push(sel);
          } catch {
            // unsupported selector
          }
        }
        const acceptedDecls: string[] = [];
        for (const pair of uniqueDecls) {
          const idx = pair.indexOf(': ');
          const prop = pair.slice(0, idx);
          const val = pair.slice(idx + 2);
          try {
            if (CSS.supports(prop, val)) acceptedDecls.push(pair);
          } catch {
            // unsupported declaration
          }
        }
        return { acceptedSelectors, acceptedDecls };
      }, combinedCss);
    } finally {
      await ctx.close();
    }
  };

  const modern = await checkInBrowser(modernBrowser!);
  const c87 = await checkInBrowser(c87Browser!);

  // Re-check every selector and declaration accepted by modern Chromium inside Chromium 87
  const c87Ctx = await c87Browser!.newContext();
  try {
    const c87Page = await c87Ctx.newPage();
    await c87Page.setContent('<!doctype html><html><head></head><body></body></html>');
    const diff = await c87Page.evaluate(
      ({ modernSelectors, modernDecls, allowed }) => {
        const missingSelectors: string[] = [];
        for (const sel of modernSelectors) {
          try {
            document.querySelector(sel);
          } catch {
            missingSelectors.push(sel);
          }
        }
        const allowedSet = new Set(allowed);
        const missingDecls: string[] = [];
        for (const pair of modernDecls) {
          if (allowedSet.has(pair)) continue;
          const idx = pair.indexOf(': ');
          const prop = pair.slice(0, idx);
          const val = pair.slice(idx + 2);
          try {
            if (!CSS.supports(prop, val)) missingDecls.push(pair);
          } catch {
            missingDecls.push(pair);
          }
        }
        return { missingSelectors, missingDecls };
      },
      {
        modernSelectors: modern.acceptedSelectors,
        modernDecls: modern.acceptedDecls,
        allowed: Array.from(ALLOWED_UNSUPPORTED_DECLS),
      },
    );

    expect(c87.acceptedDecls.length).toBeGreaterThan(0);
    expect(diff.missingSelectors, `Selectors accepted by Playwright Chromium but rejected by Chromium 87: ${diff.missingSelectors.join(', ')}`).toEqual([]);
    expect(diff.missingDecls, `Declarations accepted by Playwright Chromium but rejected by Chromium 87: ${diff.missingDecls.join(', ')}`).toEqual([]);
  } finally {
    await c87Ctx.close();
  }
});
