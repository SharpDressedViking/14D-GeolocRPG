import { describe, expect, it } from 'vitest';
import { SPRITES } from '../../src/data/sprites';
import { CLASSES } from '../../src/data/classes';
import { ENEMIES } from '../../src/data/enemies';
import { PLACES } from '../../src/data/places';
import indexHtml from '../../index.html?raw';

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
  it('cover every place, class and enemy', () => {
    const icons = [...Object.values(PLACES), ...Object.values(CLASSES), ...Object.values(ENEMIES)].map((d) => strip(d.icon));
    expect(icons.filter((i) => !SPRITES[i])).toEqual([]);
  });
  it('cover every emoji shown in the game (typography excepted)', () => {
    // Plain text symbols that stay as text: arrows, close/check marks, legal signs.
    const TEXT = new Set([...'←→↑↓↖↗↙↘↳✕✓™©']);
    const re = /\p{Extended_Pictographic}\uFE0F?(?:\u200D\p{Extended_Pictographic}\uFE0F?)*|[◎☰]/gu;
    const sources: Record<string, string> = {
      ...import.meta.glob<string>('../../src/**/*.ts', { query: '?raw', import: 'default', eager: true }),
      'index.html': indexHtml,
    };
    delete sources['../../src/data/sprites.ts'];
    const missing = new Set<string>();
    for (const [f, text] of Object.entries(sources)) {
      for (const m of text.matchAll(re)) {
        const e = strip(m[0]);
        if (e.includes('\u200D') || TEXT.has(e) || SPRITES[e]) continue;
        missing.add(`${e} (${f})`);
      }
    }
    expect([...missing]).toEqual([]);
  });
});
