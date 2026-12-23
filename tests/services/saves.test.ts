import { describe, expect, it } from 'vitest';
import { deserialize, serialize } from '../../src/saves';
import raw from '../saves/v10.json?raw';

function collectCoords(obj: unknown, path = '$', out: { path: string; lat: number; lon: number }[] = []): { path: string; lat: number; lon: number }[] {
  if (!obj || typeof obj !== 'object') return out;
  if (Array.isArray(obj)) {
    obj.forEach((item, i) => collectCoords(item, `${path}[${i}]`, out));
    return out;
  }
  const rec = obj as Record<string, unknown>;
  if (typeof rec.lat === 'number' && typeof rec.lon === 'number') {
    out.push({ path, lat: rec.lat, lon: rec.lon });
  }
  for (const [k, v] of Object.entries(rec)) {
    collectCoords(v, `${path}.${k}`, out);
  }
  return out;
}

describe('sample save v10.json', () => {
  const parsed = JSON.parse(raw);

  it('has version 10 and every content required by DES-11', () => {
    expect(parsed.version).toBe(10);
    expect(parsed.companions.length).toBeGreaterThan(0);
    expect(parsed.reserve.length).toBeGreaterThan(0);
    expect(parsed.gear.some((g: { affixes?: string[] }) => (g.affixes?.length ?? 0) > 0)).toBe(true);
    expect(parsed.base).not.toBeNull();
    expect(parsed.base.storage.some((g: { affixes?: string[] }) => (g.affixes?.length ?? 0) > 0)).toBe(true);
    expect(parsed.quests.some((q: { done: boolean }) => !q.done)).toBe(true);
    expect(parsed.campaign.started).toBe(true);
    expect(parsed.zones.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(parsed.zones.list.length).toBeGreaterThan(0);
    expect(parsed.journal.fightsWon).toBeGreaterThan(0);
    expect(parsed.journal.places.length).toBeGreaterThan(0);
    expect(Object.keys(parsed.journal.defeated).length).toBeGreaterThan(0);
  });

  it('keeps every coordinate within 0.1 degrees of 45.0 / 9.0', () => {
    const coords = collectCoords(parsed);
    expect(coords.length).toBeGreaterThan(0);
    for (const c of coords) {
      expect(Math.abs(c.lat - 45.0), `${c.path}.lat`).toBeLessThanOrEqual(0.1);
      expect(Math.abs(c.lon - 9.0), `${c.path}.lon`).toBeLessThanOrEqual(0.1);
    }
  });

  it('round-trips through deserialize and serialize identically', () => {
    const s = deserialize(raw);
    expect(JSON.parse(serialize(s))).toEqual(parsed);
  });
});
