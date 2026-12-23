import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { vi } from 'vitest';
import { init, readSave, serialize } from '../../src/saves';
import { SAVE_VERSION } from '../../src/state';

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

const sampleFiles = import.meta.glob('../saves/v*.json', {
  eager: true,
  query: '?raw',
  import: 'default',
}) as Record<string, string>;

describe('sample saves level 3 checks (DES-68)', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', makeMemoryStorage());
    init('dev');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('has contiguous sample versions from 10 up to SAVE_VERSION (11)', () => {
    const versions = Object.keys(sampleFiles)
      .map((p) => Number(p.match(/v(\d+)\.json$/)?.[1]))
      .sort((a, b) => a - b);

    expect(versions.length).toBeGreaterThan(0);
    expect(versions[0]).toBe(10);
    expect(versions[versions.length - 1]).toBe(SAVE_VERSION);
    for (let v = 10; v <= SAVE_VERSION; v++) {
      expect(versions).toContain(v);
    }
  });

  it('loads and migrates every sample file with outcome ok and lossless round-trip', () => {
    for (const [path, raw] of Object.entries(sampleFiles)) {
      const orig = JSON.parse(raw);
      const res = readSave(raw);
      expect(res.outcome, path).toBe('ok');
      if (res.outcome !== 'ok') continue;
      expect(res.battleDropped, path).toBe(false);
      expect(res.state.version, path).toBe(SAVE_VERSION);

      for (const key of Object.keys(orig)) {
        if (key === 'version') continue;
        expect((res.state as unknown as Record<string, unknown>)[key], `${path}.${key}`).toEqual(orig[key]);
      }

      if (orig.version < SAVE_VERSION) {
        expect(res.state.savedAt, `${path}.savedAt`).toBe(Date.now());
        expect(res.state.battle, `${path}.battle`).toBeNull();
      }

      // Rewrite and re-read yields the same document
      const rewritten = serialize(res.state);
      const reread = readSave(rewritten);
      expect(reread.outcome, `${path} reread`).toBe('ok');
      if (reread.outcome === 'ok') {
        expect(reread.state, `${path} round-trip`).toEqual(res.state);
      }
    }
  });
});
