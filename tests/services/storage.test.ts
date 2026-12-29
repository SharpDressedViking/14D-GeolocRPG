import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as storage from '../../src/storage';

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null;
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

describe('storage (DES-1)', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', makeMemoryStorage());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('accepts every key enumerated in DES-1 and rejects any other', () => {
    const allowed = [
      'urbanrpg.save',
      'urbanrpg.save.old',
      'urbanrpg.copy.day.2026-06-15',
      'urbanrpg.copy.before.migration',
      'urbanrpg.copy.before.import',
      'urbanrpg.copy.before.newgame',
      'urbanrpg.copy.unreadable.1718438400000',
      'urbanrpg.install',
      'urbanrpg.lang',
      'urbanrpg.update.pending',
      'urbanrpg.update.seen',
      'urbanrpg.update.tried',
      'urbanrpg.backup',
      'urbanrpg.poiCache.v5',
      'urbanrpg.poiStory.v1',
      'urbanrpg.roads.v1',
      'urbanrpg.poiEndpoint',
      'urbanrpg.poiBackoff',
    ];
    for (const k of allowed) {
      expect(storage.set(k, 'x'), k).toBe(true);
      expect(storage.get(k), k).toBe('x');
      storage.remove(k);
      expect(storage.get(k), k).toBeNull();
    }
    const disallowed = [
      'urbanrpg.other',
      'urbanrpg.copy.day.26-06-15',
      'urbanrpg.copy.unreadable.abc',
      'foo',
    ];
    for (const k of disallowed) {
      expect(() => storage.get(k), k).toThrow();
      expect(() => storage.set(k, 'x'), k).toThrow();
      expect(() => storage.remove(k), k).toThrow();
    }
  });

  it('generates urbanrpg.install as 6 [a-z0-9] chars and writes it only once', () => {
    const mem = makeMemoryStorage();
    const setItem = vi.spyOn(mem, 'setItem');
    vi.stubGlobal('localStorage', mem);

    const first = storage.installId();
    expect(first).toMatch(/^[a-z0-9]{6}$/);
    const second = storage.installId();
    expect(second).toBe(first);
    expect(storage.get('urbanrpg.install')).toBe(first);
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(setItem).toHaveBeenCalledWith('urbanrpg.install', first);
  });

  it('behaves as absent and does not write when localStorage is unreadable', () => {
    const setItem = vi.fn();
    const removeItem = vi.fn();
    vi.stubGlobal('localStorage', {
      length: 0,
      clear: vi.fn(),
      getItem: vi.fn(() => {
        throw new Error('SecurityError');
      }),
      key: vi.fn(() => null),
      removeItem,
      setItem,
    });
    expect(storage.get('urbanrpg.save')).toBeNull();
    expect(storage.set('urbanrpg.save', '{"new":true}')).toBe(false);
    storage.remove('urbanrpg.save');
    expect(storage.installId()).toBe('');
    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(storage.keys()).toEqual([]);
  });

  it('returns empty string from installId when urbanrpg.install is readable but not writable', () => {
    const setItem = vi.fn(() => {
      throw new Error('QuotaExceededError');
    });
    vi.stubGlobal('localStorage', {
      length: 0,
      clear: vi.fn(),
      getItem: vi.fn(() => null),
      key: vi.fn(() => null),
      removeItem: vi.fn(),
      setItem,
    });
    expect(storage.installId()).toBe('');
    expect(setItem).toHaveBeenCalledTimes(1);
  });
});
