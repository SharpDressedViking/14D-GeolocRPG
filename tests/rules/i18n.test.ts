import { afterAll, describe, expect, it } from 'vitest';
import { tr, useLang, hasTranslation } from '../../src/i18n';
import { CLASSES } from '../../src/data/classes';
import { ENEMIES } from '../../src/data/enemies';
import { ITEMS } from '../../src/data/items';
import { ABILITIES } from '../../src/data/talents';
import { PLACES } from '../../src/data/places';

describe('i18n', () => {
  afterAll(() => useLang('en'));

  it('English is unchanged', () => {
    useLang('en');
    expect(tr('Veteran Pigeon')).toBe('Veteran Pigeon');
  });

  it('translates exact strings, patterns and names inside patterns', () => {
    useLang('it');
    expect(tr('Veteran Pigeon')).toBe('Piccione Veterano');
    expect(tr('📣 Dignity')).toBe('📣 Dignità');
    expect(tr('Needs 2 points')).toBe('Servono 2 punti');
    expect(tr('Needs Road Rage')).toBe('Richiede Rabbia al Volante');
    expect(tr('Power 5 · Faccia Tosta B. A direct hit.')).toBe('Potenza 5 · Faccia Tosta B. Un colpo diretto.');
    expect(tr('Sharp ×2: +6% damage')).toBe('Affilato ×2: +6% danni');
    expect(tr('Unknown words stay')).toBe('Unknown words stay');
  });

  it('every class, enemy, item, ability and place has an Italian name', () => {
    const missing: string[] = [];
    const check = (s: string | undefined) => { if (s && !hasTranslation(s)) missing.push(s); };
    for (const c of Object.values(CLASSES)) [c.name, c.role, c.style, c.playstyle, c.strengths, c.weaknesses].forEach(check);
    for (const e of Object.values(ENEMIES)) {
      [e.name, e.plural, e.line, e.special.name, e.enrage?.name, e.enrage?.line].forEach(check);
      e.moves?.forEach((m) => check(m.name));
    }
    for (const i of Object.values(ITEMS)) [i.name, i.desc].forEach(check);
    for (const a of Object.values(ABILITIES)) [a.name, a.desc].forEach(check);
    for (const p of Object.values(PLACES)) [p.name, p.desc].forEach(check);
    expect(missing).toEqual([]);
  });
});

describe('i18n tracker lines', () => {
  afterAll(() => useLang('en'));
  it('translates objective lines', () => {
    useLang('it');
    expect(tr('📣 Ask the Clerk')).toBe('📣 Chiedi all\'Impiegata');
    expect(tr('Go to Bar Sport · 120 m away')).toBe('Vai presso Bar Sport · a 120 m');
    expect(tr('📜 Pest Control')).toBe('📜 Disinfestazione');
    expect(tr('2/4 Veteran Pigeons defeated')).toBe('Piccioni Veterani: 2/4 KO');
    expect(tr('1.20 km / 3.00 km walked')).toBe('1.20 km / 3.00 km percorsi');
  });
});
