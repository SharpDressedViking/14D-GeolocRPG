import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => true),
  status: vi.fn(),
  requestPermission: vi.fn(),
  write: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: mocks.isNativePlatform },
  registerPlugin: vi.fn(() => ({
    status: mocks.status,
    requestPermission: mocks.requestPermission,
    write: mocks.write,
  })),
}));

import { askBackupPermission, backupStatus, writeBackup } from '../../src/backup';
import type { CopyEnvelope } from '../../src/saves';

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

const SAMPLE_SAVE = JSON.stringify({ version: 11, hero: 'Alice', gold: 42 });
const SAMPLE_ENVELOPE: CopyEnvelope = {
  format: 1,
  reason: 'external',
  seq: 3,
  savedAt: 1781510400000,
  day: '2026-06-15',
  build: 'abc123def456',
  hero: { name: 'Alice', classId: 'warrior', level: 2 },
  text: SAMPLE_SAVE,
};

describe('backup (DES-10, DES-30, INV-5)', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', makeMemoryStorage());
    localStorage.setItem('urbanrpg.install', 'abc123');
    mocks.isNativePlatform.mockReturnValue(true);
    mocks.status.mockReset();
    mocks.requestPermission.mockReset();
    mocks.write.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('calls BackupFile.write with DES-10 name, external envelope, install, and keep 3', async () => {
    mocks.write.mockResolvedValue({ name: 'urban-quest-2026-06-15-abc123.json' });

    const res = await writeBackup({ ...SAMPLE_ENVELOPE, reason: 'day' });
    expect(res).toEqual({ ok: true, name: 'urban-quest-2026-06-15-abc123.json' });
    expect(mocks.write).toHaveBeenCalledTimes(1);

    const arg = mocks.write.mock.calls[0][0];
    expect(arg.name).toBe('urban-quest-2026-06-15-abc123.json');
    expect(arg.install).toBe('abc123');
    expect(arg.keep).toBe(3);

    // INV-5 & R3/R-8: envelope preserves all fields and text is identical to the save text
    const parsed = JSON.parse(arg.text) as CopyEnvelope;
    expect(parsed.format).toBe(1);
    expect(parsed.reason).toBe('external');
    expect(parsed.seq).toBe(SAMPLE_ENVELOPE.seq);
    expect(parsed.savedAt).toBe(SAMPLE_ENVELOPE.savedAt);
    expect(parsed.day).toBe(SAMPLE_ENVELOPE.day);
    expect(parsed.build).toBe(SAMPLE_ENVELOPE.build);
    expect(parsed.hero).toEqual(SAMPLE_ENVELOPE.hero);
    expect(parsed.text).toBe(SAMPLE_SAVE);
  });

  it('maps each DES-30 error code: permission, space, io', async () => {
    for (const code of ['permission', 'space', 'io'] as const) {
      // Message deliberately omits the code word so mapErrorCode must read err.code (R3/R-8).
      mocks.write.mockRejectedValueOnce(Object.assign(new Error('native write failed'), { code }));
      const res = await writeBackup(SAMPLE_ENVELOPE);
      expect(res).toEqual({ ok: false, error: code });
    }
  });

  it('returns unavailable in the browser without touching native plugin', async () => {
    mocks.isNativePlatform.mockReturnValue(false);
    expect(await backupStatus()).toBe('unavailable');
    expect(await askBackupPermission()).toBe('unavailable');
    expect(mocks.status).not.toHaveBeenCalled();
    expect(mocks.requestPermission).not.toHaveBeenCalled();
  });

  it('forwards granted/prompt/denied status and requestPermission on native', async () => {
    mocks.status.mockResolvedValueOnce({ permission: 'granted' });
    expect(await backupStatus()).toBe('granted');
    mocks.requestPermission.mockResolvedValueOnce({ permission: 'denied' });
    expect(await askBackupPermission()).toBe('denied');
  });
});
