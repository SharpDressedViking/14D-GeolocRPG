import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import v10Raw from '../saves/v10.json?raw';
import * as savesMod from '../../src/saves';
import {
  clearCurrent,
  exportText,
  externalCopy,
  init,
  keepUnreadable,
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

  it('exports the exact closed list of DES-31 functions and nothing else (R2/R-10)', () => {
    const exported = Object.keys(savesMod).sort();
    expect(exported).toEqual([
      'clearCurrent',
      'exportText',
      'externalCopy',
      'init',
      'keepUnreadable',
      'listCopies',
      'loadCurrent',
      'readCopy',
      'readSave',
      'replaceCurrent',
      'startNew',
      'stopWriting',
      'writeCurrent',
    ]);
  });

  it('externalCopy returns a DES-6 envelope with reason external or null when empty', () => {
    expect(externalCopy()).toBeNull();
    const s = newGame('Aldo', 'warrior');
    expect(writeCurrent(s, null)).toBe(true);
    const raw = localStorage.getItem('urbanrpg.save')!;
    const env = externalCopy();
    expect(env).not.toBeNull();
    expect(env!.format).toBe(1);
    expect(env!.reason).toBe('external');
    expect(env!.seq).toBe(1);
    expect(env!.build).toBe('build-a');
    expect(env!.hero).toEqual({ name: 'Aldo', classId: 'warrior', level: s.player.level });
    expect(env!.text).toBe(raw);
  });

  it('exportText produces the exact text writeCurrent would write without mutating state or storage', () => {
    const s = newGame('Aldo', 'warrior');
    const origSavedAt = s.savedAt;
    const text = exportText(s, null);
    expect(s.savedAt).toBe(origSavedAt);
    expect(localStorage.getItem('urbanrpg.save')).toBeNull();
    expect(writeCurrent(s, null)).toBe(true);
    expect(localStorage.getItem('urbanrpg.save')).toBe(text);
  });

  it('keepUnreadable preserves raw save once and returns true if already copied', () => {
    expect(keepUnreadable()).toBe(false);
    const broken = '{broken';
    localStorage.setItem('urbanrpg.save', broken);
    expect(keepUnreadable()).toBe(true);
    expect(keepUnreadable()).toBe(true);
    const copies = listCopies().filter((c) => c.reason === 'unreadable');
    expect(copies.length).toBe(1);
    expect(readCopy(copies[0].key)).toBe(broken);
    expect(localStorage.getItem('urbanrpg.save')).toBe(broken);
  });
});

function collectCoords(value: unknown, path: string, out: { path: string; lat: number; lon: number }[] = []) {
  if (!value || typeof value !== 'object') return out;
  if (Array.isArray(value)) {
    value.forEach((item, i) => collectCoords(item, `${path}[${i}]`, out));
    return out;
  }
  const obj = value as Record<string, unknown>;
  if (typeof obj.lat === 'number' && typeof obj.lon === 'number') {
    out.push({ path, lat: obj.lat, lon: obj.lon });
  }
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'lat' || k === 'lon') continue;
    collectCoords(v, path ? `${path}.${k}` : k, out);
  }
  return out;
}

describe('v10 sample save content and coordinates (DES-11, DES-68)', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', makeMemoryStorage());
    init('build-a');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('has version 10 and every required DES-11 content item', () => {
    const doc = JSON.parse(v10Raw);
    expect(doc.version).toBe(10);
    expect(Array.isArray(doc.companions) && doc.companions.length > 0).toBe(true);
    expect(Array.isArray(doc.reserve) && doc.reserve.length > 0).toBe(true);
    expect(Array.isArray(doc.gear) && doc.gear.some((g: { affixes?: unknown[] }) => Array.isArray(g.affixes) && g.affixes.length > 0)).toBe(true);
    expect(doc.base).not.toBeNull();
    expect(Array.isArray(doc.base.storage) && doc.base.storage.some((g: { affixes?: unknown[] }) => Array.isArray(g.affixes) && g.affixes.length > 0)).toBe(true);
    expect(Array.isArray(doc.quests) && doc.quests.some((q: { done?: boolean }) => q.done === false)).toBe(true);
    expect(doc.campaign?.started).toBe(true);
    expect(typeof doc.zones?.day === 'string' && doc.zones.day.length > 0).toBe(true);
    expect(Array.isArray(doc.zones?.list) && doc.zones.list.length > 0).toBe(true);
    expect(doc.journal).toBeTruthy();
    expect(
      (doc.journal.fightsWon ?? 0) + (doc.journal.questsDone ?? 0) + (doc.journal.zonesCleared ?? 0),
    ).toBeGreaterThan(0);
    expect(Array.isArray(doc.journal.places) && doc.journal.places.length > 0).toBe(true);
  });

  it('keeps every coordinate within 0.1° of 45.0 / 9.0', () => {
    const doc = JSON.parse(v10Raw);
    const coords = collectCoords(doc, 'v10');
    expect(coords.length).toBeGreaterThan(0);
    for (const c of coords) {
      expect(Math.abs(c.lat - 45.0), `${c.path}.lat=${c.lat}`).toBeLessThanOrEqual(0.1);
      expect(Math.abs(c.lon - 9.0), `${c.path}.lon=${c.lon}`).toBeLessThanOrEqual(0.1);
    }
  });

  it('reads cleanly and round-trips through serialize identically', () => {
    const first = readSave(v10Raw);
    expect(first.outcome).toBe('ok');
    if (first.outcome !== 'ok') return;
    const written = exportText(first.state, null);
    const second = readSave(written);
    expect(second.outcome).toBe('ok');
    if (second.outcome !== 'ok') return;
    expect(second.state).toEqual(first.state);
  });
});
