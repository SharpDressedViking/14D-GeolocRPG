import { beforeEach, describe, expect, it, vi } from 'vitest';

const updater = {
  notifyAppReady: vi.fn(async () => ({})),
  current: vi.fn(async () => ({ bundle: { id: 'builtin' } })),
  list: vi.fn(async () => ({ bundles: [] as any[] })),
  download: vi.fn(async (o: { version: string }) => ({ id: 'b1', version: o.version, status: 'success' })),
  set: vi.fn(async () => {}),
};
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock('@capgo/capacitor-updater', () => ({ CapacitorUpdater: updater }));

const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => store.set(k, v),
  removeItem: (k: string) => store.delete(k),
};
let local = { web: 'aaa', native: 'n1' };
let remote: { web: string; native: string; sha256?: string } = { web: 'aaa', native: 'n1' };
(globalThis as any).fetch = vi.fn(async (url: string) => ({ ok: true, json: async () => (url.startsWith('./') ? local : remote) }));

const mod = await import('../../src/update');

describe('Android self-update', () => {
  beforeEach(() => {
    store.clear();
    vi.clearAllMocks();
    mod.update.status = 'idle';
    mod.update.local = null;
  });

  it('does nothing when already on the latest build', async () => {
    local = { web: 'aaa', native: 'n1' };
    remote = { web: 'aaa', native: 'n1' };
    await mod.checkForUpdate();
    expect(mod.update.status).toBe('latest');
    expect(updater.download).not.toHaveBeenCalled();
  });

  it('downloads a new web build and applies it at the next start', async () => {
    remote = { web: 'bbb', native: 'n1', sha256: 'abc' };
    await mod.checkForUpdate();
    expect(mod.update.status).toBe('ready');
    expect(updater.download).toHaveBeenCalledWith(expect.objectContaining({ version: 'bbb', checksum: 'abc' }));
    expect(updater.set).not.toHaveBeenCalled(); // never mid-game
    updater.list.mockResolvedValueOnce({ bundles: [{ id: 'b1', version: 'bbb', status: 'success' }] });
    expect(await mod.startUpdater()).toBe(true);
    expect(updater.set).toHaveBeenCalledWith({ id: 'b1' });
    expect(store.size).toBe(0); // one try only
  });

  it('asks for a new APK when the native part changed', async () => {
    remote = { web: 'ccc', native: 'n2' };
    await mod.checkForUpdate();
    expect(mod.update.status).toBe('apk');
    expect(updater.download).not.toHaveBeenCalled();
  });

  it('starts normally when the pending bundle is gone', async () => {
    store.set('urbanrpg.update.pending', JSON.stringify({ id: 'gone', version: 'x' }));
    expect(await mod.startUpdater()).toBe(false);
    expect(updater.set).not.toHaveBeenCalled();
  });
});
