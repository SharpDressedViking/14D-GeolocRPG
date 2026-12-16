import { describe, expect, it } from 'vitest';
import { SPRITES } from '../src/data/sprites';
import { CLASSES } from '../src/data/classes';
import { ENEMIES } from '../src/data/enemies';
import { PLACES } from '../src/data/places';

const strip = (e: string) => e.replace(/️/g, '');

describe('pixel sprites', () => {
  it('fit in 16x16 and use only palette letters', () => {
    for (const [k, sp] of Object.entries(SPRITES)) {
      expect(sp.rows.length, k).toBeLessThanOrEqual(16);
      for (const r of sp.rows) {
        expect(r.length, k).toBeLessThanOrEqual(16);
        expect(r, k).toMatch(/^[.owkKaArRbBgGeEnNpPsS]*$/);
      }
    }
  });
  it('cover every place, class and regular enemy (zone bosses: emoji for now)', () => {
    const icons = [...Object.values(PLACES), ...Object.values(CLASSES), ...Object.values(ENEMIES).filter((e) => !e.zoneBoss)].map((d) => strip(d.icon));
    expect(icons.filter((i) => !SPRITES[i])).toEqual([]);
  });
});
