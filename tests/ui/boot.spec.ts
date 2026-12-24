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

  test('exception during gioco entry shows recovery, keeps save intact, never calls notifyAppReady', async ({ context }) => {
    const phone = await createPhone(context, { allow: { consoleErrors: true } });
    const badSave = makeSave({ player: { ...V11_SAVE.player, level: 1 } });
    const rawSave = JSON.stringify(badSave);
    await phone.context.addInitScript((raw) => {
      localStorage.setItem('urbanrpg.save', raw);
      // Force an exception inside step 1..5 of App.start() by making $('#game') throw on classList.remove
      const origQs = document.querySelector.bind(document);
      let tripped = false;
      document.querySelector = ((sel: string) => {
        const el = origQs(sel);
        if (sel === '#game' && el && !tripped) {
          tripped = true;
          const origRemove = el.classList.remove.bind(el.classList);
          el.classList.remove = () => {
            el.classList.remove = origRemove;
            throw new Error('simulated boot crash');
          };
        }
        return el;
      }) as typeof document.querySelector;
    }, rawSave);
    await phone.page.goto('/');
    await expect(phone.page.locator('#create')).toBeVisible();
    await expect(phone.page.locator('.recovery-block')).toBeVisible();
    const currentRaw = await phone.page.evaluate(() => localStorage.getItem('urbanrpg.save'));
    expect(currentRaw).toBe(rawSave);
    const hasUnreadableCopy = await phone.page.evaluate(() => {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('urbanrpg.copy.unreadable.')) return true;
      }
      return false;
    });
    expect(hasUnreadableCopy).toBe(true);
    const readyCalls = phone.nativeCalls.filter((c) => c.plugin === 'CapacitorUpdater' && c.method === 'notifyAppReady');
    expect(readyCalls).toHaveLength(0);
  });

  test('silent native call in aggiornamento times out after 3 s and game starts', async ({ context }) => {
    const phone = await createPhone(context);
    await phone.context.addInitScript(() => {
      localStorage.setItem('urbanrpg.update.pending', JSON.stringify({ id: 'b99', version: 'nextver' }));
      const origPost = (window as any).androidBridge.postMessage;
      (window as any).androidBridge.postMessage = (raw: string) => {
        try {
          const msg = JSON.parse(raw);
          if (msg.pluginId === 'CapacitorUpdater' && msg.methodName === 'getCurrentBundle') {
            return; // silent forever
          }
        } catch {}
        return origPost(raw);
      };
    });
    await phone.page.goto('/');
    await phone.page.clock.runFor(3100);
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
