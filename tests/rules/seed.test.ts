import { describe, expect, it, vi } from 'vitest';
import { rand } from '../../src/util';
import { fnv1a, mulberry32 } from '../setup';

describe('seed and clock (DES-61)', () => {
  it('installs mulberry32 seeded by FNV-1a of the test file name on both Math.random and rand', () => {
    const expected = mulberry32(fnv1a('seed.test.ts'));
    expect(Math.random()).toBe(expected());
    expect(rand()).toBe(expected());
    expect(Math.random()).toBe(expected());
    expect(rand()).toBe(expected());
  });

  it('freezes the clock at 2026-06-15 10:00 Europe/Rome and only advances when moved', () => {
    const t0 = Date.now();
    const d = new Date(t0);
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Rome',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
    expect(fmt).toBe('15/06/2026, 10:00');
    expect(Date.now()).toBe(t0);
    vi.advanceTimersByTime(60_000);
    expect(Date.now()).toBe(t0 + 60_000);
  });
});
