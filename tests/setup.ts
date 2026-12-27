import { beforeAll, expect, vi } from 'vitest';
import { setRng } from '../src/util';

export const FIXED_TIME_ISO = '2026-06-15T08:00:00.000Z'; // 2026-06-15 10:00 Europe/Rome (CEST, UTC+2)

export function fnv1a(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function installSeedAndClock(): void {
  const testPath = expect.getState().testPath ?? 'default.test.ts';
  const name = testPath.split(/[\\/]/).pop() ?? 'default.test.ts';
  const rng = mulberry32(fnv1a(name));
  setRng(rng);
  Math.random = rng;
  vi.useFakeTimers();
  vi.setSystemTime(new Date(FIXED_TIME_ISO));
}

installSeedAndClock();
beforeAll(() => {
  installSeedAndClock();
});
