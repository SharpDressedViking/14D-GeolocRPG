import { describe, expect, it } from 'vitest';
import { backoffDelay, buildQuery, ENDPOINTS, parseOverpass, SAME_TYPE_MIN_GAP } from '../src/pois';
import { distance, offset } from '../src/util';

describe('overpass fetching', () => {
  it('backs off 1 → 15 minutes and caps there', () => {
    expect(backoffDelay(1)).toBe(60_000);
    expect(backoffDelay(3)).toBe(5 * 60_000);
    expect(backoffDelay(5)).toBe(15 * 60_000);
    expect(backoffDelay(50)).toBe(15 * 60_000);
  });
  it('keeps the main instance as last resort and uses a short server timeout', () => {
    expect(ENDPOINTS.length).toBeGreaterThanOrEqual(3);
    expect(ENDPOINTS[ENDPOINTS.length - 1]).toContain('overpass-api.de');
    expect(buildQuery(45, 9)).toContain('[timeout:15]');
  });
});

describe('same-type places close together', () => {
  const C = { lat: 45.4643, lon: 9.1901 };
  const at = (id: number, dn: number, tags: Record<string, string>) => {
    const o = offset(C, dn, 0);
    return { type: 'node', id, lat: o.lat, lon: o.lon, tags };
  };
  it('merges three bars on one corner but keeps other types and farther bars', () => {
    const json = {
      elements: [
        at(1, 100, { amenity: 'bar' }),
        at(2, 110, { amenity: 'cafe', name: 'Bar Sport' }),
        at(3, 120, { amenity: 'pub', name: 'The Pub' }),
        at(4, 105, { amenity: 'pharmacy', name: 'Farmacia' }),
        at(5, 300, { amenity: 'cafe', name: 'Caffè Lontano' }),
      ],
    };
    const pois = parseOverpass(json, C);
    const taverns = pois.filter((p) => p.type === 'tavern').map((p) => p.name);
    expect(taverns).toEqual(['Bar Sport', 'Caffè Lontano']);
    expect(pois.some((p) => p.type === 'alchemist')).toBe(true);
    for (const a of pois) for (const b of pois) if (a !== b && a.type === b.type) expect(distance(a, b)).toBeGreaterThanOrEqual(SAME_TYPE_MIN_GAP);
  });
});

describe('places spread over the whole area', () => {
  const C = { lat: 45.4643, lon: 9.1901 };
  it('keeps far bars too: no count cap nearest to where places were loaded', () => {
    const elements = [];
    let id = 1;
    for (let n = -450; n <= 450; n += 150) {
      for (let e = -450; e <= 450; e += 150) {
        if (Math.hypot(n, e) > 480) continue;
        const o = offset(C, n, e);
        elements.push({ type: 'node', id: id++, lat: o.lat, lon: o.lon, tags: { amenity: 'bar', name: `Bar ${id}` } });
      }
    }
    const taverns = parseOverpass({ elements }, C).filter((p) => p.type === 'tavern');
    expect(taverns.length).toBe(elements.length);
    expect(Math.max(...taverns.map((p) => distance(C, p)))).toBeGreaterThan(400);
  });
});
