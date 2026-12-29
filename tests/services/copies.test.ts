import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearCurrent,
  init,
  listCopies,
  loadCurrent,
  readCopy,
  replaceCurrent,
  startNew,
  writeCurrent,
} from '../../src/saves';
import { newGame, SAVE_VERSION } from '../../src/state';
import v10Raw from '../saves/v10.json?raw';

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

describe('internal copies and invariants (DES-4, DES-5, DES-6, DES-8, DES-9)', () => {
  let mem: Storage;
  beforeEach(() => {
    mem = makeMemoryStorage();
    vi.stubGlobal('localStorage', mem);
    vi.setSystemTime(new Date('2026-06-15T10:00:00+02:00'));
    init('build-a');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('INV-2: unreadable or newer save is preserved until a verified copy exists', () => {
    const broken = '{corrupt save';
    localStorage.setItem('urbanrpg.save', broken);

    // Copy write fails -> startNew and replaceCurrent are blocked
    const origSet = mem.setItem.bind(mem);
    const failCopy = vi.spyOn(mem, 'setItem').mockImplementation((k: string, v: string) => {
      if (k.startsWith('urbanrpg.copy.unreadable.')) throw new Error('QuotaExceededError');
      return origSet(k, v);
    });
    expect(loadCurrent().outcome).toBe('unreadable');
    expect(localStorage.getItem('urbanrpg.save')).toBe(broken);
    expect(startNew(newGame('New', 'bard'))).toBe(false);
    expect(replaceCurrent(JSON.stringify(newGame('New', 'bard')), 'import')).toBe(false);
    failCopy.mockRestore();

    // Retry with space available -> verified copy written with exact text
    init('build-a');
    expect(loadCurrent().outcome).toBe('unreadable');
    const copies = listCopies();
    expect(copies.length).toBe(1);
    expect(copies[0].reason).toBe('unreadable');
    expect(readCopy(copies[0].key)).toBe(broken);
    expect(localStorage.getItem('urbanrpg.save')).toBe(broken);
  });

  it('INV-5: copy text is character-for-character identical to the copied text', () => {
    const raw = JSON.stringify(newGame('Élodie', 'wizard'));
    localStorage.setItem('urbanrpg.save', raw);
    expect(replaceCurrent(JSON.stringify(newGame('Marco', 'rogue')), 'import')).toBe(true);
    const copy = listCopies().find((c) => c.reason === 'import')!;
    expect(readCopy(copy.key)).toBe(raw);
  });

  it('INV-6: deleting all cache keys does not change the save document or coins after load and write', () => {
    const s = newGame('Aldo', 'warrior');
    s.coins = 321;
    expect(writeCurrent(s, null)).toBe(true);
    localStorage.setItem('urbanrpg.roads.v1', '{}');
    localStorage.setItem('urbanrpg.poiStory.v1', '{}');
    localStorage.setItem('urbanrpg.poiCache.v5', '{}');
    const before = localStorage.getItem('urbanrpg.save');

    localStorage.removeItem('urbanrpg.roads.v1');
    localStorage.removeItem('urbanrpg.poiStory.v1');
    localStorage.removeItem('urbanrpg.poiCache.v5');

    const loaded = loadCurrent();
    expect(loaded.outcome).toBe('ok');
    if (loaded.outcome !== 'ok') return;
    expect(loaded.state.coins).toBe(321);
    expect(writeCurrent(loaded.state, null)).toBe(true);
    expect(localStorage.getItem('urbanrpg.save')).toBe(before);
  });

  it('INV-7: import, migration, and new game do not replace urbanrpg.save without a successful copy', () => {
    const origSet = mem.setItem.bind(mem);

    // Import
    const s1 = newGame('Aldo', 'warrior');
    expect(startNew(s1)).toBe(true);
    const beforeImport = localStorage.getItem('urbanrpg.save');
    const failImport = vi.spyOn(mem, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === 'urbanrpg.copy.before.import') throw new Error('QuotaExceededError');
      return origSet(k, v);
    });
    expect(replaceCurrent(JSON.stringify(newGame('Other', 'bard')), 'import')).toBe(false);
    expect(localStorage.getItem('urbanrpg.save')).toBe(beforeImport);
    failImport.mockRestore();

    // New game
    const failNew = vi.spyOn(mem, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === 'urbanrpg.copy.before.newgame') throw new Error('QuotaExceededError');
      return origSet(k, v);
    });
    expect(clearCurrent()).toBe(false);
    expect(localStorage.getItem('urbanrpg.save')).toBe(beforeImport);
    failNew.mockRestore();
  });

  it('failed migration copy prevents writing the converted v11 document (DES-8)', () => {
    localStorage.setItem('urbanrpg.save', v10Raw);
    const origSet = mem.setItem.bind(mem);
    const failMig = vi.spyOn(mem, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === 'urbanrpg.copy.before.migration') throw new Error('QuotaExceededError');
      return origSet(k, v);
    });

    const loaded = loadCurrent();
    expect(loaded.outcome).toBe('ok');
    if (loaded.outcome !== 'ok') return;
    expect(loaded.state.version).toBe(SAVE_VERSION);
    expect(writeCurrent(loaded.state, null)).toBe(false);
    expect(localStorage.getItem('urbanrpg.save')).toBe(v10Raw);
    failMig.mockRestore();
  });

  it('keeps at most 3 daily copies (highest seq)', () => {
    const s = newGame('Aldo', 'warrior');
    for (let d = 10; d <= 14; d++) {
      vi.setSystemTime(new Date(`2026-06-${d}T10:00:00+02:00`));
      expect(writeCurrent(s, null)).toBe(true);
    }
    const days = listCopies().filter((c) => c.reason === 'day');
    expect(days.length).toBe(3);
    expect(days.map((d) => d.day)).toEqual(['2026-06-13', '2026-06-12', '2026-06-11']);
  });

  it('frees space in DES-5 order and never deletes before.* or unreadable.* copies', () => {
    const s = newGame('Aldo', 'warrior');
    expect(writeCurrent(s, null)).toBe(true);
    localStorage.setItem('urbanrpg.roads.v1', 'r');
    localStorage.setItem('urbanrpg.poiStory.v1', 'p');
    localStorage.setItem('urbanrpg.poiCache.v5', 'c');
    localStorage.setItem('urbanrpg.copy.before.import', JSON.stringify({ format: 1, reason: 'import', seq: 1, savedAt: 1, day: '2026-06-01', build: 'b', hero: null, text: 'keep1' }));
    localStorage.setItem('urbanrpg.copy.unreadable.1', JSON.stringify({ format: 1, reason: 'unreadable', seq: 2, savedAt: 2, day: '2026-06-01', build: 'b', hero: null, text: 'keep2' }));
    localStorage.setItem('urbanrpg.copy.day.2026-06-11', JSON.stringify({ format: 1, reason: 'day', seq: 3, savedAt: 3, day: '2026-06-11', build: 'b', hero: null, text: 'd1' }));
    localStorage.setItem('urbanrpg.copy.day.2026-06-12', JSON.stringify({ format: 1, reason: 'day', seq: 4, savedAt: 4, day: '2026-06-12', build: 'b', hero: null, text: 'd2' }));

    const removed: string[] = [];
    const origRemove = mem.removeItem.bind(mem);
    const origSet = mem.setItem.bind(mem);
    const removeSpy = vi.spyOn(mem, 'removeItem').mockImplementation((k: string) => {
      removed.push(k);
      return origRemove(k);
    });
    const setSpy = vi.spyOn(mem, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === 'urbanrpg.save') throw new Error('QuotaExceededError');
      return origSet(k, v);
    });

    expect(writeCurrent(s, null)).toBe(false);
    expect(removed).toEqual([
      'urbanrpg.roads.v1',
      'urbanrpg.poiStory.v1',
      'urbanrpg.poiCache.v5',
      'urbanrpg.copy.day.2026-06-11',
    ]);
    // Last day copy, before.*, and unreadable.* must remain
    expect(localStorage.getItem('urbanrpg.copy.day.2026-06-12')).not.toBeNull();
    expect(localStorage.getItem('urbanrpg.copy.before.import')).not.toBeNull();
    expect(localStorage.getItem('urbanrpg.copy.unreadable.1')).not.toBeNull();

    removeSpy.mockRestore();
    setSpy.mockRestore();
  });

  // R2/R-1: outdated save must not be deleted if save.old write fails
  it('DES-9: keeps urbanrpg.save when writing urbanrpg.save.old fails for an outdated save (R2/R-1)', () => {
    const outdated = JSON.stringify({ version: 1, player: { name: 'Old' } });
    localStorage.setItem('urbanrpg.save', outdated);

    const origSet = mem.setItem.bind(mem);
    const failOld = vi.spyOn(mem, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === 'urbanrpg.save.old') throw new Error('QuotaExceededError');
      return origSet(k, v);
    });
    expect(loadCurrent().outcome).toBe('outdated');
    expect(localStorage.getItem('urbanrpg.save')).toBe(outdated);
    expect(localStorage.getItem('urbanrpg.save.old')).toBeNull();
    failOld.mockRestore();

    // When save.old succeeds, raw text is copied and urbanrpg.save is removed
    expect(loadCurrent().outcome).toBe('outdated');
    expect(localStorage.getItem('urbanrpg.save.old')).toBe(outdated);
    expect(localStorage.getItem('urbanrpg.save')).toBeNull();
  });

  // R2/R-2: unreadable-but-writable storage must fail startNew, clearCurrent, replaceCurrent, writeCurrent
  it('DES-8/INV-7: returns false without copying/overwriting/deleting when storage is unreadable but writable (R2/R-2)', () => {
    const s = newGame('Aldo', 'warrior');
    expect(startNew(s)).toBe(true);
    const original = localStorage.getItem('urbanrpg.save');

    const origGet = mem.getItem.bind(mem);
    const blockRead = vi.spyOn(mem, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    const setSpy = vi.spyOn(mem, 'setItem');
    const rmSpy = vi.spyOn(mem, 'removeItem');

    expect(writeCurrent(newGame('New', 'bard'), null)).toBe(false);
    expect(startNew(newGame('New', 'bard'))).toBe(false);
    expect(clearCurrent()).toBe(false);
    expect(replaceCurrent(JSON.stringify(newGame('Other', 'bard')), 'import')).toBe(false);
    expect(setSpy).not.toHaveBeenCalled();
    expect(rmSpy).not.toHaveBeenCalled();

    blockRead.mockRestore();
    setSpy.mockRestore();
    rmSpy.mockRestore();
    expect(origGet('urbanrpg.save')).toBe(original);
  });

  // R2/R-6: read-back mismatch rejects copy without replacing urbanrpg.save
  it('DES-6/INV-2: rejects copy when read-back text differs from written text (R2/R-6)', () => {
    const broken = '{corrupt-readback';
    localStorage.setItem('urbanrpg.save', broken);
    const origSet = mem.setItem.bind(mem);
    const corruptWrite = vi.spyOn(mem, 'setItem').mockImplementation((k: string, v: string) => {
      if (k.startsWith('urbanrpg.copy.unreadable.')) {
        return origSet(k, v.replace(broken, '{tampered'));
      }
      return origSet(k, v);
    });
    expect(loadCurrent().outcome).toBe('unreadable');
    expect(localStorage.getItem('urbanrpg.save')).toBe(broken);
    expect(startNew(newGame('New', 'bard'))).toBe(false);
    corruptWrite.mockRestore();
  });

  // R2/R-6: envelope fields (seq, build, hero, day key), no duplicate unreadable copy, immediate retry after each removal
  it('DES-6/DES-8/DES-9: writes seq/build/hero, day in key, deduplicates unreadable copies, and stops freeing space as soon as write succeeds (R2/R-6)', () => {
    const s = newGame('Aldo', 'warrior');
    vi.setSystemTime(new Date('2026-06-15T10:00:00+02:00'));
    expect(writeCurrent(s, null)).toBe(true);
    vi.setSystemTime(new Date('2026-06-16T10:00:00+02:00'));
    expect(writeCurrent(s, null)).toBe(true);

    const dayKey = 'urbanrpg.copy.day.2026-06-15';
    const rawEnv = localStorage.getItem(dayKey);
    expect(rawEnv).not.toBeNull();
    const env = JSON.parse(rawEnv!);
    expect(env.seq).toBe(1);
    expect(env.build).toBe('build-a');
    expect(env.hero).toEqual({ name: 'Aldo', classId: 'warrior', level: s.player.level });
    expect(env.day).toBe('2026-06-15');

    // Immediate retry after removing the first cache key
    localStorage.setItem('urbanrpg.roads.v1', 'r');
    localStorage.setItem('urbanrpg.poiStory.v1', 'p');
    const origSet = mem.setItem.bind(mem);
    let attempts = 0;
    const failOnce = vi.spyOn(mem, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === 'urbanrpg.save' && attempts++ === 0) throw new Error('QuotaExceededError');
      return origSet(k, v);
    });
    expect(writeCurrent(s, null)).toBe(true);
    expect(localStorage.getItem('urbanrpg.roads.v1')).toBeNull();
    expect(localStorage.getItem('urbanrpg.poiStory.v1')).toBe('p');
    failOnce.mockRestore();

    // Unreadable copy is not duplicated
    localStorage.setItem('urbanrpg.save', '{dup');
    expect(loadCurrent().outcome).toBe('unreadable');
    expect(loadCurrent().outcome).toBe('unreadable');
    expect(listCopies().filter((c) => c.reason === 'unreadable').length).toBe(1);
  });

  // R2/R-8: after unreadable copy fails once, freeing space allows startNew without reboot
  it('DES-9: retries failed unreadable copy in startNew without requiring restart (R2/R-8)', () => {
    const broken = '{needs-space';
    localStorage.setItem('urbanrpg.save', broken);

    const origSet = mem.setItem.bind(mem);
    const failCopy = vi.spyOn(mem, 'setItem').mockImplementation((k: string, v: string) => {
      if (k.startsWith('urbanrpg.copy.unreadable.')) throw new Error('QuotaExceededError');
      return origSet(k, v);
    });
    expect(loadCurrent().outcome).toBe('unreadable');
    expect(startNew(newGame('New', 'bard'))).toBe(false);
    failCopy.mockRestore();

    // No init() / reboot: freeing space allows startNew to succeed and preserves the unreadable copy first
    expect(startNew(newGame('New', 'bard'))).toBe(true);
    const unreads = listCopies().filter((c) => c.reason === 'unreadable');
    expect(unreads.length).toBe(1);
    expect(readCopy(unreads[0].key)).toBe(broken);
    const loaded = loadCurrent();
    expect(loaded.outcome).toBe('ok');
    if (loaded.outcome === 'ok') expect(loaded.state.player.name).toBe('New');
  });
});
