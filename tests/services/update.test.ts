import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => true),
  notifyAppReady: vi.fn(async () => {}),
  current: vi.fn(async () => ({ bundle: { id: 'builtin', version: 'builtin' } })),
  list: vi.fn(async () => ({ bundles: [] as any[] })),
  download: vi.fn(async () => ({ id: 'b1', version: 'newweb000000' })),
  set: vi.fn(async () => {}),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: mocks.isNativePlatform },
}));

vi.mock('@capgo/capacitor-updater', () => ({
  CapacitorUpdater: {
    notifyAppReady: mocks.notifyAppReady,
    current: mocks.current,
    list: mocks.list,
    download: mocks.download,
    set: mocks.set,
  },
}));

import { applyUpdateNow, checkForUpdate, localBuild, startUpdater, stopCheck, update, updateLabel } from '../../src/update';

const VALID_SHA = 'a'.repeat(64);

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.get(k) ?? null;
    },
    key(i: number) {
      return [...map.keys()][i] ?? null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    setItem(k: string, v: string) {
      map.set(k, String(v));
    },
  };
}

function jsonResp(obj: unknown, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('update (DES-29, DES-53)', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', makeMemoryStorage());
    vi.stubGlobal('navigator', { onLine: true });
    mocks.isNativePlatform.mockReturnValue(true);
    mocks.list.mockResolvedValue({ bundles: [] });
    mocks.download.mockResolvedValue({ id: 'b1', version: 'newweb000000' });
    mocks.set.mockResolvedValue(undefined);
    update.status = 'idle';
    update.local = null;
    update.remote = null;
    update.error = '';
    update.lastCheck = 0;
    update.onChange = () => {};
    update.notify = () => {};
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('row 1: release <= local.release does nothing (equal and smaller)', async () => {
    update.local = { release: 1005, web: 'aaa111222333', native: 'nat111222333', save: 11 };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResp({ release: 1005, web: 'bbb111222333', native: 'nat999888777', save: 11, sha256: VALID_SHA })),
    );
    await checkForUpdate(true);
    expect(update.status).toBe('latest');
    expect(mocks.download).not.toHaveBeenCalled();

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResp({ release: 1004, web: 'bbb111222333', native: 'nat999888777', save: 11, sha256: VALID_SHA })),
    );
    await checkForUpdate(true);
    expect(update.status).toBe('latest');
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it('row 2: different native proposes APK without downloading', async () => {
    const notify = vi.fn();
    update.notify = notify;
    update.local = { release: 1001, web: 'aaa111222333', native: 'nat111222333', save: 11 };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResp({ release: 1002, web: 'bbb111222333', native: 'nat999888777', save: 11, sha256: VALID_SHA })),
    );
    await checkForUpdate(true);
    expect(update.status).toBe('apk');
    expect(mocks.download).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('row 3: same native and same web does nothing', async () => {
    update.local = { release: 1001, web: 'aaa111222333', native: 'nat111222333', save: 11 };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResp({ release: 1002, web: 'aaa111222333', native: 'nat111222333', save: 11, sha256: VALID_SHA })),
    );
    await checkForUpdate(true);
    expect(update.status).toBe('latest');
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it('row 4: same native and different web downloads zip with sha256 verification', async () => {
    update.local = { release: 1001, web: 'aaa111222333', native: 'nat111222333', save: 11 };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResp({ release: 1002, web: 'newweb000000', native: 'nat111222333', save: 11, sha256: VALID_SHA })),
    );
    await checkForUpdate(true);
    expect(mocks.download).toHaveBeenCalledWith({
      url: expect.stringContaining('web-bundle.zip?v=newweb000000'),
      version: 'newweb000000',
      checksum: VALID_SHA,
    });
    expect(update.status).toBe('ready');

    await applyUpdateNow();
    expect(localStorage.getItem('urbanrpg.update.tried')).toBe('newweb000000');
    expect(mocks.set).toHaveBeenCalledWith({ id: 'b1' });
  });

  it('discards zip when sha256 is missing or rejected by updater', async () => {
    update.local = { release: 1001, web: 'aaa111222333', native: 'nat111222333', save: 11 };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResp({ release: 1002, web: 'newweb000000', native: 'nat111222333', save: 11 })),
    );
    await checkForUpdate(true);
    expect(update.status).toBe('error');
    expect(mocks.download).not.toHaveBeenCalled();

    // Wrong checksum fails download
    mocks.download.mockRejectedValueOnce(new Error('checksum mismatch'));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResp({ release: 1002, web: 'newweb000000', native: 'nat111222333', save: 11, sha256: 'b'.repeat(64) })),
    );
    await checkForUpdate(true);
    expect(update.status).toBe('error');
  });

  it('does not re-download a version that was already tried and did not start', async () => {
    localStorage.setItem('urbanrpg.update.tried', 'badweb000000');
    update.local = { release: 1001, web: 'aaa111222333', native: 'nat111222333', save: 11 };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResp({ release: 1002, web: 'badweb000000', native: 'nat111222333', save: 11, sha256: VALID_SHA })),
    );
    await checkForUpdate(true);
    expect(mocks.download).not.toHaveBeenCalled();
    expect(update.status).toBe('latest');
  });

  it('stopCheck restores previous status (including non-idle) and does not stop a download', async () => {
    update.status = 'apk';
    update.local = { release: 1001, web: 'aaa111222333', native: 'nat111222333', save: 11 };
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        });
      }),
    );
    const p = checkForUpdate(true);
    expect(update.status).toBe('checking');
    stopCheck();
    await p;
    expect(update.status).toBe('apk');

    // Does not affect 'downloading'
    update.status = 'downloading';
    stopCheck();
    expect(update.status).toBe('downloading');
  });

  it('startUpdater records tried version and removes pending before switching', async () => {
    localStorage.setItem('urbanrpg.update.pending', JSON.stringify({ id: 'b2', version: 'web000222333' }));
    mocks.current.mockResolvedValueOnce({ bundle: { id: 'builtin', version: 'builtin' } });
    mocks.list.mockResolvedValueOnce({ bundles: [{ id: 'b2', status: 'success' }] });

    const switched = await startUpdater();
    expect(switched).toBe(true);
    expect(localStorage.getItem('urbanrpg.update.pending')).toBeNull();
    expect(localStorage.getItem('urbanrpg.update.tried')).toBe('web000222333');
    expect(mocks.set).toHaveBeenCalledWith({ id: 'b2' });
  });

  it('applyUpdateNow does not mark version as tried when CapacitorUpdater.set rejects', async () => {
    localStorage.setItem('urbanrpg.update.pending', JSON.stringify({ id: 'b3', version: 'web000333444' }));
    mocks.set.mockRejectedValueOnce(new Error('set refused'));

    await applyUpdateNow();
    expect(localStorage.getItem('urbanrpg.update.tried')).toBeNull();
    expect(JSON.parse(localStorage.getItem('urbanrpg.update.pending')!)).toEqual({
      id: 'b3',
      version: 'web000333444',
    });
    expect(update.status).toBe('error');
    expect(update.error).toContain('set refused');
  });

  it('localBuild returns web from version.json or dev if missing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResp({ release: 0, web: 'deadbeef1234', native: 'nat1', save: 11 })),
    );
    expect(await localBuild()).toBe('deadbeef1234');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not found', { status: 404 })),
    );
    expect(await localBuild()).toBe('dev');
  });

  it('updateLabel hides HTTP status codes and raw errors (DES-46)', () => {
    update.status = 'error';
    update.error = 'HTTP 503';
    expect(updateLabel()).toBe('Could not check for updates. Try again later.');
    expect(updateLabel()).not.toContain('503');
    expect(updateLabel()).not.toContain('HTTP');

    update.error = 'offline';
    expect(updateLabel()).toBe('Offline: could not check for updates.');
  });

  it('reports offline error when navigator.onLine is false during checkForUpdate', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await checkForUpdate(true);
    expect(update.status).toBe('error');
    expect(update.error).toBe('offline');
  });

  it('sets error status when update.json response is invalid', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.includes('update.json')
          ? new Response('{not json', { status: 200, headers: { 'content-type': 'application/json' } })
          : jsonResp({ release: 1000, web: 'aaa111222333', native: 'nat1', save: 11 }),
      ),
    );
    await checkForUpdate(true);
    expect(update.status).toBe('error');
  });
});
