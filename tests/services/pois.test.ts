import { describe, expect, it } from 'vitest';
import { backoffDelay, ENDPOINTS } from '../../src/overpass';
import { buildQuery } from '../../src/pois';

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
