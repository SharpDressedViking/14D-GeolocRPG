import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearCurrent,
  init,
  listCopies,
  loadCurrent,
  readCopy,
  readSave,
  replaceCurrent,
  startNew,
  stopWriting,
  writeCurrent,
} from '../../src/saves';
import { newGame } from '../../src/state';

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear() { map.clear(); },
    getItem(k: string) { return map.has(k) ? map.get(k)! : null; },
    key(i: number) { return [...map.keys()][i] ?? null; },
    removeItem(k: string) { map.delete(k); },
    setItem(k: string, v: string) { map.set(k, String(v)); },
  };
}

describe('saves contract (DES-31)', () => {
  let mem: Storage;
  beforeEach(() => {
    mem = makeMemoryStorage();
    vi.stubGlobal('localStorage', mem);
    init('build-a');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns none when storage is empty', () => {
    expect(loadCurrent()).toEqual({ outcome: 'none' });
  });

  it('startNew writes a game and loadCurrent reads it back as ok', () => {
    const s = newGame('Aldo', 'warrior');
    expect(startNew(s)).toBe(true);
    const loaded = loadCurrent();
    expect(loaded.outcome).toBe('ok');
    if (loaded.outcome !== 'ok') return;
    expect(loaded.state.player.name).toBe('Aldo');
    expect(loaded.battleDropped).toBe(false);
  });

  it('writeCurrent updates savedAt and returns false on write failure', () => {
    const s = newGame('Aldo', 'warrior');
    expect(writeCurrent(s, null)).toBe(true);
    expect(s.savedAt).toBe(Date.now());

    const setSpy = vi.spyOn(mem, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(writeCurrent(s, null)).toBe(false);
    setSpy.mockRestore();
  });

  it('stopWriting blocks subsequent writes', () => {
    const s = newGame('Aldo', 'warrior');
    stopWriting();
    expect(writeCurrent(s, null)).toBe(false);
    expect(startNew(s)).toBe(false);
    expect(replaceCurrent(JSON.stringify(s), 'import')).toBe(false);
    expect(clearCurrent()).toBe(false);
  });

  it('replaceCurrent copies existing save, replaces it, and blocks subsequent writes', () => {
    const s1 = newGame('Aldo', 'warrior');
    expect(startNew(s1)).toBe(true);

    const s2 = newGame('Bea', 'bard');
    expect(replaceCurrent(JSON.stringify(s2), 'import')).toBe(true);

    // Further writes blocked until reload
    expect(writeCurrent(s1, null)).toBe(false);

    // Copy exists with original save
    const copies = listCopies();
    expect(copies.some((c) => c.reason === 'import')).toBe(true);
    const imp = copies.find((c) => c.reason === 'import')!;
    expect(readCopy(imp.key)).toContain('"Aldo"');
    expect(readSave(readCopy(imp.key)!).outcome).toBe('ok');

    // Current save is Bea
    init('build-a');
    const loaded = loadCurrent();
    expect(loaded.outcome).toBe('ok');
    if (loaded.outcome === 'ok') expect(loaded.state.player.name).toBe('Bea');
  });

  it('replaceCurrent returns false for invalid save text without changing anything', () => {
    const s1 = newGame('Aldo', 'warrior');
    expect(startNew(s1)).toBe(true);
    expect(replaceCurrent('{bad json', 'import')).toBe(false);
    const loaded = loadCurrent();
    expect(loaded.outcome).toBe('ok');
    if (loaded.outcome === 'ok') expect(loaded.state.player.name).toBe('Aldo');
  });

  it('clearCurrent copies existing save, removes urbanrpg.save, and blocks subsequent writes', () => {
    const s = newGame('Aldo', 'warrior');
    expect(startNew(s)).toBe(true);
    expect(clearCurrent()).toBe(true);
    expect(localStorage.getItem('urbanrpg.save')).toBeNull();
    expect(writeCurrent(s, null)).toBe(false);

    const copies = listCopies();
    expect(copies.some((c) => c.reason === 'newgame')).toBe(true);
    expect(readCopy(copies.find((c) => c.reason === 'newgame')!.key)).toContain('"Aldo"');
  });
});
