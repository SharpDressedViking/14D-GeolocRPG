import { describe, expect, it } from 'vitest';
import { SPRITES } from '../../src/data/sprites';
import { CLASSES } from '../../src/data/classes';
import { ENEMIES } from '../../src/data/enemies';
import { PLACES } from '../../src/data/places';
import indexHtml from '../../index.html?raw';

const strip = (e: string) => e.replace(/️/g, '');

describe('pixel sprites', () => {
  it('fit in 32x32 and use only palette letters', () => {
    for (const [k, sp] of Object.entries(SPRITES)) {
      expect(sp.rows.length, k).toBeLessThanOrEqual(32);
      for (const r of sp.rows) {
        expect(r.length, k).toBeLessThanOrEqual(32);
        expect(r, k).toMatch(/^[.owkKaArRbBgGeEnNpPsS]*$/);
      }
    }
  });
  it('cover every place, class and enemy', () => {
    const icons = [...Object.values(PLACES), ...Object.values(CLASSES), ...Object.values(ENEMIES)].map((d) => strip(d.icon));
    expect(icons.filter((i) => !SPRITES[i])).toEqual([]);
  });
  it('no sprite is empty and sprites use the 32x32 canvas (RC/R-3)', () => {
    const empty: string[] = [];
    let hasWiderThan16 = false;
    let hasTallerThan16 = false;
    for (const [k, sp] of Object.entries(SPRITES)) {
      if (sp.rows.length === 0 || sp.rows.every((r) => !/[^.]/.test(r))) {
        empty.push(k);
      }
      if (sp.rows.length > 16) hasTallerThan16 = true;
      if (sp.rows.some((r) => r.length > 16)) hasWiderThan16 = true;
    }
    expect(empty).toEqual([]);
    expect(hasWiderThan16).toBe(true);
    expect(hasTallerThan16).toBe(true);
  });
  it('boss icons are not shared with other enemies or places (RC/R-3)', () => {
    const placeIcons = new Set(Object.values(PLACES).map((p) => strip(p.icon)));
    const counts = new Map<string, string[]>();
    for (const e of Object.values(ENEMIES)) {
      const icon = strip(e.icon);
      const list = counts.get(icon) ?? [];
      list.push(e.id);
      counts.set(icon, list);
    }
    const shared: string[] = [];
    for (const e of Object.values(ENEMIES)) {
      if (!e.boss) continue;
      const icon = strip(e.icon);
      if (placeIcons.has(icon)) shared.push(`${e.id} shares ${icon} with a place`);
      const owners = counts.get(icon) ?? [];
      if (owners.length > 1) shared.push(`${e.id} shares ${icon} with ${owners.join(', ')}`);
    }
    expect(shared).toEqual([]);
  });
  it('brands removed in ba3d105 do not return in src or Italian dictionaries (RC/R-3)', () => {
    const BANNED = /\b(whatsapp|tachipirina|amuchina)\b/i;
    const sources: Record<string, string> = {
      ...import.meta.glob<string>('../../src/**/*.ts', { query: '?raw', import: 'default', eager: true }),
      ...import.meta.glob<string>('../../src/i18n/it/*.txt', { query: '?raw', import: 'default', eager: true }),
    };
    const hits: string[] = [];
    for (const [f, text] of Object.entries(sources)) {
      const m = BANNED.exec(text);
      if (m) hits.push(`${f}: ${m[0]}`);
    }
    expect(hits).toEqual([]);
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
