import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { createPhone } from './phone';

const HERE = dirname(fileURLToPath(import.meta.url));
const V11_SAVE = JSON.parse(readFileSync(join(HERE, '..', 'saves', 'v11.json'), 'utf8'));

function makeSave(overrides: Record<string, unknown> = {}) {
  const s = structuredClone(V11_SAVE);
  s.tutorial = { ...(s.tutorial ?? {}), done: true, step: 99, unread: null };
  s.campaign = { ...(s.campaign ?? {}), unread: null, pendingChoice: null };
  return { ...s, ...overrides };
}

test.describe('boot (DES-34, INV-18)', () => {
  test('outcome none -> creazione, notifyAppReady called once', async ({ context }) => {
    const phone = await createPhone(context);
    await phone.page.goto('/');
    await expect(phone.page.locator('#create')).toBeVisible();
    await expect(phone.page.locator('.name-input')).toBeVisible();
    const readyCalls = phone.nativeCalls.filter((c) => c.plugin === 'CapacitorUpdater' && c.method === 'notifyAppReady');
    expect(readyCalls).toHaveLength(1);
    phone.assertClean();
  });

  test('outcome outdated -> creazione, notifyAppReady called once', async ({ context }) => {
    const phone = await createPhone(context);
    await phone.context.addInitScript(() => {
      localStorage.setItem('urbanrpg.save', JSON.stringify({ version: 1, player: { name: 'Old' } }));
    });
    await phone.page.goto('/');
    await expect(phone.page.locator('#create')).toBeVisible();
    await expect(phone.page.locator('.name-input')).toBeVisible();
    const readyCalls = phone.nativeCalls.filter((c) => c.plugin === 'CapacitorUpdater' && c.method === 'notifyAppReady');
    expect(readyCalls).toHaveLength(1);
    phone.assertClean();
  });

  test('outcome unreadable -> ripristino, notifyAppReady called once', async ({ context }) => {
    const phone = await createPhone(context);
    await phone.context.addInitScript(() => {
      localStorage.setItem('urbanrpg.save', '{not valid json');
    });
    await phone.page.goto('/');
    await expect(phone.page.locator('#create')).toBeVisible();
    await expect(phone.page.locator('.recovery-block')).toBeVisible();
    const readyCalls = phone.nativeCalls.filter((c) => c.plugin === 'CapacitorUpdater' && c.method === 'notifyAppReady');
    expect(readyCalls).toHaveLength(1);
    phone.assertClean();
  });

  test('outcome newer -> ripristino, notifyAppReady called once', async ({ context }) => {
    const phone = await createPhone(context);
    const newer = makeSave({ version: 99 });
    await phone.context.addInitScript((raw) => {
      localStorage.setItem('urbanrpg.save', raw);
    }, JSON.stringify(newer));
    await phone.page.goto('/');
    await expect(phone.page.locator('#create')).toBeVisible();
    await expect(phone.page.locator('.recovery-block')).toBeVisible();
    await expect(phone.page.locator('.recovery-block')).toContainText(/newer version/i);
    const readyCalls = phone.nativeCalls.filter((c) => c.plugin === 'CapacitorUpdater' && c.method === 'notifyAppReady');
    expect(readyCalls).toHaveLength(1);
    phone.assertClean();
  });

  test('outcome ok -> gioco, notifyAppReady called once, no save write before step 7', async ({ context }) => {
    const phone = await createPhone(context);
    const save = makeSave();
    await phone.context.addInitScript((raw) => {
      localStorage.setItem('urbanrpg.save', raw);
      const writes: { key: string; at: string }[] = [];
      (window as any).__bootWrites = writes;
      const origSet = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k: string, v: string) {
        if (k === 'urbanrpg.save') {
          const gameVisible = !document.getElementById('game')?.classList.contains('hidden');
          writes.push({ key: k, at: gameVisible ? 'after-game-visible' : 'before-game-visible' });
        }
        return origSet.call(this, k, v);
      };
    }, JSON.stringify(save));
    await phone.page.goto('/');
    await expect(phone.page.locator('#game')).toBeVisible();
    const writes = await phone.page.evaluate(() => (window as any).__bootWrites as { key: string; at: string }[]);
    expect(writes.length).toBeGreaterThanOrEqual(1);
    expect(writes.every((w) => w.at === 'after-game-visible')).toBe(true);
    const readyCalls = phone.nativeCalls.filter((c) => c.plugin === 'CapacitorUpdater' && c.method === 'notifyAppReady');
    expect(readyCalls).toHaveLength(1);
    phone.assertClean();
  });

  test('INV-18: mid-run zones of every type are closed on boot', async ({ context }) => {
    const phone = await createPhone(context);
    const save = makeSave({
      zones: {
        day: '2026-06-15',
        cells: ['0:0'],
        list: [{
          id: 'z-daily',
          name: 'Daily Park',
          theme: 'park',
          lat: 45.0,
          lon: 9.0,
          found: true,
          wave: 2,
          run: true,
          cleared: false,
        }],
      },
      campaign: {
        act: 1,
        step: 1,
        done: false,
        day: '2026-06-15',
        stepsToday: 0,
        progress: 0,
        unread: null,
        pendingChoice: null,
        zone: {
          id: 'z-story',
          name: 'Story Alley',
          theme: 'park',
          lat: 45.001,
          lon: 9.001,
          found: true,
          wave: 1,
          run: true,
          cleared: false,
        },
      },
      tutorial: {
        done: false,
        step: 3,
        unread: null,
        zone: {
          id: 'z-tut',
          name: 'Tutorial Yard',
          theme: 'park',
          lat: 45.002,
          lon: 9.002,
          found: true,
          wave: 1,
          run: true,
          cleared: false,
        },
      },
    });
    await phone.context.addInitScript((raw) => {
      localStorage.setItem('urbanrpg.save', raw);
    }, JSON.stringify(save));
    await phone.page.goto('/');
    await expect(phone.page.locator('#game')).toBeVisible();
    const state = await phone.page.evaluate(() => JSON.parse(localStorage.getItem('urbanrpg.save')!));
    expect(state.zones.list[0].run).toBe(false);
    expect(state.zones.list[0].wave).toBe(0);
    expect(state.campaign.zone.run).toBe(false);
    expect(state.campaign.zone.wave).toBe(0);
    expect(state.tutorial.zone.run).toBe(false);
    expect(state.tutorial.zone.wave).toBe(0);
    phone.assertClean();
  });

  test('battle from another build is dropped, spawn kept +10 min, logged and noticed', async ({ context }) => {
    const phone = await createPhone(context);
    const baseTime = Date.parse('2026-06-15T10:00:00+02:00');
    const save = makeSave({
      spawns: [{
        id: 'sp-drop-1',
        lat: 45.0,
        lon: 9.0,
        enemies: [{ id: 'pigeon', level: 1 }],
        expires: baseTime + 30_000,
      }],
      battle: {
        build: 'other-build-999',
        origin: { lat: 45.0, lon: 9.0 },
        spawnId: 'sp-drop-1',
        party: [],
        enemies: [],
        actor: 'p0',
        time: 0,
        turnNo: 1,
        round: 1,
        log: [],
        boss: false,
        hostile: false,
        phase: 'input',
        before: { coins: 12, inventory: {}, gear: [], cur: {} },
      },
    });
    await phone.context.addInitScript((raw) => {
      localStorage.setItem('urbanrpg.save', raw);
    }, JSON.stringify(save));
    await phone.page.goto('/');
    await expect(phone.page.locator('#game')).toBeVisible();
    await expect(phone.page.locator('.notice-card')).toBeVisible();
    await expect(phone.page.locator('.notice-card')).toContainText(/interrupted battle/i);
    const state = await phone.page.evaluate(() => JSON.parse(localStorage.getItem('urbanrpg.save')!));
    expect(state.battle).toBeNull();
    const sp = state.spawns.find((x: any) => x.id === 'sp-drop-1');
    expect(sp).toBeDefined();
    expect(sp.expires).toBeGreaterThanOrEqual(baseTime + 10 * 60_000);
    expect(state.log.some((l: any) => String(l.text ?? l).includes('interrupted battle'))).toBe(true);
    phone.assertClean();
  });

  test('exception during gioco entry stops the game, keeps save intact, and new character stays saved', async ({ context }) => {
    const phone = await createPhone(context, { allow: { consoleErrors: true } });
    const badSave = makeSave({ player: { ...V11_SAVE.player, name: 'OLD', level: 1 } });
    const rawSave = JSON.stringify(badSave);
    await phone.context.addInitScript((raw) => {
      localStorage.setItem('urbanrpg.save', raw);
      // Force an exception AFTER step 5 registers visibilitychange/offline/online/error/unhandledrejection listeners.
      let listenersRegistered = false;
      let tripped = false;
      const origAdd = window.addEventListener.bind(window);
      window.addEventListener = ((type: string, listener: any, options?: any) => {
        if (type === 'unhandledrejection') listenersRegistered = true;
        return origAdd(type, listener, options);
      }) as typeof window.addEventListener;
      const origQs = document.querySelector.bind(document);
      document.querySelector = ((sel: string) => {
        if (listenersRegistered && !tripped && sel === '#hud') {
          tripped = true;
          throw new Error('simulated late boot crash');
        }
        return origQs(sel);
      }) as typeof document.querySelector;
    }, rawSave);
    await phone.page.goto('/');
    await expect(phone.page.locator('#create')).toBeVisible();
    await expect(phone.page.locator('.recovery-block')).toBeVisible();
    const currentRaw = await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'));
    expect(currentRaw).toBe(rawSave);
    const hasUnreadableCopy = await phone.page.evaluate((expected) => {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('urbanrpg.copy.unreadable.')) {
          const env = JSON.parse(localStorage.getItem(k)!);
          if (env.text === expected) return true;
        }
      }
      return false;
    }, rawSave);
    expect(hasUnreadableCopy).toBe(true);
    const readyCalls = phone.nativeCalls.filter((c) => c.plugin === 'CapacitorUpdater' && c.method === 'notifyAppReady');
    expect(readyCalls).toHaveLength(0);

    // R8/R-2: going to background and back must NOT overwrite the save or restart GPS.
    const watchCountBefore = phone.nativeCalls.filter((c) => c.plugin === 'Geolocation' && c.method === 'watchPosition').length;
    await phone.setHidden(true);
    await phone.page.clock.runFor(1000);
    expect(await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'))).toBe(rawSave);
    await phone.setHidden(false);
    await phone.page.clock.runFor(2000);
    expect(await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'))).toBe(rawSave);
    const watchCountAfter = phone.nativeCalls.filter((c) => c.plugin === 'Geolocation' && c.method === 'watchPosition').length;
    expect(watchCountAfter).toBe(watchCountBefore);

    // RC/R-1: creating a new character from recovery must NOT be overwritten by the stopped app.
    await phone.page.locator('.recovery-block button', { hasText: /create a character/i }).click();
    await phone.page.locator('.name-input').fill('NEW');
    await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
    await expect(phone.page.locator('#game')).toBeVisible();
    await phone.page.clock.runFor(6500);
    const savedAfter = await phone.page.evaluate(() => JSON.parse(localStorage.getItem('urbanrpg.save')!));
    expect(savedAfter.player.name).toBe('NEW');
  });

  test('clock is fixed on boot (DES-49)', async ({ context }) => {
    const phone = await createPhone(context);
    const baseTime = Date.parse('2026-06-15T10:00:00+02:00');
    const future = baseTime + 2 * 60 * 60_000;
    const save = makeSave({
      lastRegenAt: future,
      humiliatedUntil: future,
      cooldowns: { 'travel:1': future + 2 * 60 * 60_000 },
    });
    await phone.context.addInitScript((raw) => {
      localStorage.setItem('urbanrpg.save', raw);
    }, JSON.stringify(save));
    await phone.page.goto('/');
    await expect(phone.page.locator('#game')).toBeVisible();
    const state = await phone.page.evaluate(() => JSON.parse(localStorage.getItem('urbanrpg.save')!));
    expect(state.lastRegenAt).toBeGreaterThanOrEqual(baseTime);
    expect(state.lastRegenAt).toBeLessThanOrEqual(baseTime + 5000);
    expect(state.humiliatedUntil).toBeGreaterThanOrEqual(baseTime + 15 * 60_000);
    expect(state.humiliatedUntil).toBeLessThanOrEqual(baseTime + 15 * 60_000 + 5000);
    expect(state.cooldowns['travel:1']).toBeGreaterThanOrEqual(baseTime + 60 * 60_000);
    expect(state.cooldowns['travel:1']).toBeLessThanOrEqual(baseTime + 60 * 60_000 + 5000);
    phone.assertClean();
  });

  test('boot with page already hidden does not start GPS or request roads (R8/R-5)', async ({ context }) => {
    const phone = await createPhone(context);
    await phone.context.addInitScript((raw) => {
      localStorage.setItem('urbanrpg.save', raw);
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    }, JSON.stringify(makeSave()));
    await phone.page.goto('/');
    await phone.page.clock.runFor(2000);
    const watchCalls = phone.nativeCalls.filter((c) => c.plugin === 'Geolocation' && c.method === 'watchPosition');
    expect(watchCalls).toHaveLength(0);
    const roadRequests = phone.externalRequests.filter((r) => r.url.includes('overpass'));
    expect(roadRequests).toHaveLength(0);
    phone.assertClean();
  });

  test('pending update is applied on open (DES-34, R10/R-9)', async ({ context }) => {
    const phone = await createPhone(context);
    await phone.context.addInitScript(() => {
      localStorage.setItem('urbanrpg.update.pending', JSON.stringify({ id: 'b99', version: 'nextver' }));
      (window as any).__setCalls = [];
      const origPost = (window as any).androidBridge.postMessage;
      (window as any).androidBridge.postMessage = (raw: any) => {
        const msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (msg?.pluginId === 'CapacitorUpdater' && msg?.methodName === 'list') {
          (window as any).Capacitor.fromNative({
            callbackId: msg.callbackId,
            pluginId: msg.pluginId,
            methodName: msg.methodName,
            success: true,
            data: { bundles: [{ id: 'b99', version: 'nextver', status: 'success' }] },
          });
          return;
        }
        if (msg?.pluginId === 'CapacitorUpdater' && msg?.methodName === 'set') {
          (window as any).__setCalls.push(msg.options);
        }
        return origPost(raw);
      };
    });
    await phone.page.goto('/');
    await phone.page.clock.runFor(200);
    const setCalls = await phone.page.evaluate(() => (window as any).__setCalls);
    expect(setCalls).toEqual([{ id: 'b99' }]);
    const pending = await phone.page.evaluate(() => localStorage.getItem('urbanrpg.update.pending'));
    expect(pending).toBeNull();
    const tried = await phone.page.evaluate(() => localStorage.getItem('urbanrpg.update.tried'));
    expect(tried).toBe('nextver');
    const readyCalls = phone.nativeCalls.filter((c) => c.plugin === 'CapacitorUpdater' && c.method === 'notifyAppReady');
    expect(readyCalls).toHaveLength(0);
    phone.assertClean();
  });

  test('silent native call in aggiornamento times out after 3 s and game starts', async ({ context }) => {
    const phone = await createPhone(context);
    await phone.context.addInitScript(() => {
      localStorage.setItem('urbanrpg.update.pending', JSON.stringify({ id: 'b99', version: 'nextver' }));
      const origPost = (window as any).androidBridge.postMessage;
      (window as any).androidBridge.postMessage = (raw: any) => {
        const msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (msg?.pluginId === 'CapacitorUpdater' && msg?.methodName === 'current') {
          return; // silent forever
        }
        return origPost(raw);
      };
    });
    await phone.page.goto('/');
    await phone.page.clock.runFor(2500);
    await expect(phone.page.locator('#create')).not.toBeVisible();
    await phone.page.clock.runFor(700);
    await expect(phone.page.locator('#create')).toBeVisible();
    await expect(phone.page.locator('.name-input')).toBeVisible();
    phone.assertClean({ consoleErrors: true });
  });

  test('silent localBuild times out after 2 s and falls back to dev', async ({ context }) => {
    const phone = await createPhone(context);
    await phone.page.route('**/version.json', async () => {
      // Never fulfill or abort
    });
    await phone.page.goto('/');
    await phone.page.clock.runFor(2100);
    await expect(phone.page.locator('#create')).toBeVisible();
    await expect(phone.page.locator('.name-input')).toBeVisible();
    phone.assertClean({ badNetwork: true });
  });
});
