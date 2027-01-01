import { afterAll, describe, expect, it } from 'vitest';
import { tr, useLang, hasTranslation } from '../../src/i18n';
import { CLASSES } from '../../src/data/classes';
import { ENEMIES } from '../../src/data/enemies';
import { ITEMS } from '../../src/data/items';
import { ABILITIES } from '../../src/data/talents';
import { PLACES } from '../../src/data/places';
import { FINDS } from '../../src/data/finds';
import { ACTS } from '../../src/data/campaign';
import { UNIQUES } from '../../src/data/uniques';
import { GUIDE_STEPS } from '../../src/guide';
import { QUEST_TEXTS, QUEST_TITLES } from '../../src/data/text';
import { STATUS_INFO } from '../../src/combat';
import { IT } from '../../src/i18n/it';

const DICT_FILES = import.meta.glob('../../src/i18n/it/*.txt', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

function parseDictFile(raw: string): [string, string][] {
  const entries: [string, string][] = [];
  let key: string | null = null;
  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith('< ')) key = line.slice(2);
    else if (line.startsWith('> ') && key !== null) {
      entries.push([key, line.slice(2)]);
      key = null;
    }
  }
  return entries;
}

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

  it('every class, enemy, item, ability, place, find, quest text, status, act, unique and tutorial step has an Italian translation', () => {
    const missing: string[] = [];
    const check = (s: string | undefined) => { if (s && !hasTranslation(s)) missing.push(s); };
    for (const c of Object.values(CLASSES)) [c.name, c.role, c.style, c.playstyle, c.effect, c.strengths, c.weaknesses].forEach(check);
    for (const e of Object.values(ENEMIES)) {
      [e.name, e.plural, e.line, e.special.name, e.enrage?.name, e.enrage?.line].forEach(check);
      e.moves?.forEach((m) => check(m.name));
    }
    for (const i of Object.values(ITEMS)) [i.name, i.desc].forEach(check);
    for (const a of Object.values(ABILITIES)) [a.name, a.desc].forEach(check);
    for (const p of Object.values(PLACES)) [p.name, p.desc].forEach(check);
    for (const f of FINDS) check(f.text);
    for (const t of Object.values(QUEST_TITLES)) check(t);
    for (const list of Object.values(QUEST_TEXTS)) for (const t of list) check(t.replace('{A}', 'Bar').replace('{B}', 'Shop').replace('{T}', 'Veteran Pigeons').replace('{N}', '3').replace('{D}', '2 km'));
    for (const st of Object.values(STATUS_INFO)) [st.name, st.desc].forEach(check);
    for (const a of ACTS) check(a.title);
    for (const u of Object.values(UNIQUES)) [u.name, u.title, u.style, u.effect].forEach(check);
    for (const step of [...GUIDE_STEPS, 'done']) check(`🎓 Tutorial: ${step}.`);
    expect(missing).toEqual([]);
  });

  it('translates composite, log, backup permission, update and story lines (R4/R-10, RC/R-2)', () => {
    useLang('it');
    // R4/R-10: backup permission dialog, update lines, Happy Hour log line (R6/R-8)
    expect(tr('Backup folder permission')).toBe('Permesso cartella backup');
    expect(tr('Allow Urban Quest to save a daily backup copy in your Downloads folder so your progress survives reinstalls.')).toContain('Download');
    expect(tr('Allow')).toBe('Consenti');
    expect(tr('Waiting for the next version (version 1234567).')).toBe('In attesa della prossima versione (versione 1234567).');
    expect(tr('Waiting for the next version.')).toBe('In attesa della prossima versione.');
    expect(tr('the main story now allows two steps a day (the story tells you why it has to wait for tomorrow)')).toContain('storia principale');
    expect(tr('Happy Hour! Everyone feels great.')).toBe('Happy Hour! Tutti si sentono alla grande.');

    // RC/R-2: walking finds with trailing emoji + reward
    expect(tr('🔎 A coin under a bench. Finders keepers. 🪙 +1')).toBe('🔎 Una moneta sotto una panchina. Chi trova tiene. 🪙 +1');
    expect(tr('🔎 A croissant, still wrapped, on a café table outside. Nobody saw. 🥐 Emergency Croissant')).toContain('Cornetto');

    // RC/R-2: level up without talent point
    expect(tr('⭐ Tester reached level 2! +2 stat points.')).toBe('⭐ Tester sale al livello 2! +2 punti statistica.');
    expect(tr('Tester reached level 2! +2 stat points.')).toBe('Tester sale al livello 2! +2 punti statistica.');
    expect(tr('Tester reached level 3! +2 stat points, +1 talent point.')).toBe('Tester sale al livello 3! +2 punti statistica, +1 punto talento.');

    // RC/R-2: place type inside Ask Around, tutorial steps, Tap Water.
    expect(tr('Ask Around: 1/3 (Tavern).')).toBe('Chiedi in Giro: 1/3 (Taverna).');
    expect(tr('Ask Around: 2/3 (Travel Node).')).toBe('Chiedi in Giro: 2/3 (Nodo di Viaggio).');
    expect(tr('🎓 Tutorial: shop.')).toBe('🎓 Tutorial: negozio.');
    expect(tr('🎓 Tutorial: recruit.')).toBe('🎓 Tutorial: reclutamento.');
    expect(tr('🎓 Tutorial: tavern.')).toBe('🎓 Tutorial: taverna.');
    expect(tr('Tap Water.')).toBe('Acqua del Rubinetto.');

    // RC/R-2: act title composite line and short names
    expect(tr('Act I · The Street Committee: spared The Committee Chair')).toBe('Atto I · Il Comitato di Quartiere: risparmiato: Il Presidente del Comitato');
    expect(tr('Committee')).toBe('Comitato');
    expect(tr('President')).toBe('Presidente');

    // RC/R-2: status log lines when character name itself is translated
    expect(tr('Marta the Unbothered: Embarrassed!')).toBe('Marta Senza Pensieri: Imbarazzo!');
    expect(tr('The Committee Chair: Exhaustion!')).toBe('Il Presidente del Comitato: Sfinimento!');
    expect(tr('The Committee Chair: Back Pain!')).toBe('Il Presidente del Comitato: Mal di Schiena!');
    expect(tr('Marta the Unbothered: Heatwave!')).toBe('Marta Senza Pensieri: Afa!');

    // RC/R-2: exact ability description prefixed by bullet is not hijacked by "{0} attacks {1}."
    expect(tr(' · Draws most enemy attacks and takes 60% less damage until the end of your 2nd turn after this one.'))
      .toBe(' · Attira quasi tutti gli attacchi nemici e subisce il 60% di danni in meno fino alla fine del tuo 2° turno successivo.');
  });

  it('all 11 Italian dictionary files are loaded and non-empty (R4/R-10)', () => {
    const fileNames = Object.keys(DICT_FILES).map((p) => p.split('/').pop()!).sort();
    expect(fileNames).toEqual([
      'characters.txt', 'combat.txt', 'enemies.txt', 'hud.txt', 'items.txt',
      'panels.txt', 'places.txt', 'quests.txt', 'story.txt', 'talents.txt', 'tutorial.txt',
    ]);
    const total: Record<string, string> = {};
    for (const [path, raw] of Object.entries(DICT_FILES)) {
      const entries = parseDictFile(raw);
      expect(entries.length, path).toBeGreaterThan(0);
      for (const [k, v] of entries) {
        total[k] = v;
        expect(IT[k], `${path}: missing key ${k}`).toBeTruthy();
      }
    }
    expect(Object.keys(IT).length).toBeGreaterThanOrEqual(Object.keys(total).length);
    // Representative keys from every dictionary file so deleting a block from any single file is caught.
    useLang('it');
    const perFileMustTranslate: [string, string[]][] = [
      ['characters.txt', ['Dignity', 'Caffeine', 'Patience', 'Your health. At 0 you are out.', 'Pays for energetic abilities.', 'Pays for social and healing abilities.', 'Audacity', 'Commuter Reflexes']],
      ['combat.txt', ['Back Pain', 'Heatwave', 'Exhaustion', 'Embarrassed', 'Selfie Glow', 'Double Parked', 'Happy Hour! Everyone feels great.', 'Karaoke Night! Nobody is ready. Everybody is hyped.']],
      ['enemies.txt', ['Veteran Pigeon', 'The Street Committee Chair', 'Committee', 'President', 'Condo Board President', 'The Sign Guy', 'The Pigeon Godfather', 'Regional Sales Manager']],
      ['hud.txt', ['📡 Waiting for GPS…', '⚠️ GPS permission denied. Enable location, or use Debug mode.', 'Checking for updates…', 'Up to date.', 'Downloading update…', 'Update ready. It starts next time you open the app.', 'Backup folder permission', 'Allow']],
      ['items.txt', ['The Committee Chair', 'Street Committee Chair', 'Needs {0} points', 'Needs {0} point', '{0} reached level {1}! +{2} stat points.', 'New: {0}.', 'Learned', '{0} is fully restored.']],
      ['panels.txt', ['unique', 'Lv {0} {1}', 'You are {0} away. Get within {1} m to use it.', 'Tap Water', 'Not a valid save.', 'Save is from a newer version.', 'You have recovered your Dignity. Mostly.', 'Cleared {0}: {1}.']],
      ['places.txt', ['Tavern', 'Alchemist', 'Emporium', 'Armorer', 'Bureaucrats\' Guild', 'Travel Node', 'Hostile Zone', 'Café']],
      ['quests.txt', Object.values(QUEST_TITLES).concat([
        'A mysterious package waits at Bar. Someone at Shop "really needs it today". Do not shake it.',
        'Pick up a tray of pastries at Bar and bring it to Shop. Eating one counts as theft. Two counts as lunch.',
      ])],
      ['story.txt', ['Act I · The Street Committee', 'Ask Around', 'Ask Around: 1/3 (Tavern).', 'Act I · The Street Committee: spared The Committee Chair', 'Done', 'Out of Order · main story. {0} steps a day; the places are around your Base.', 'To be continued: the next act is still being written.', '📣 Story: new lines to read']],
      ['talents.txt', ['Road Rage', 'Double Parking', 'Bull Bar', 'Tow Truck', 'Insurance Fraud', 'SUV Energy', 'Leaded Fuel', 'Horn Blast']],
      ['tutorial.txt', ['the place marked with ❗', 'Walk within 40 m of the enemy nearby and tap it.', 'Walk to {0} (❗).', '🎓 Tutorial: fight.', '🎓 Tutorial: tavern.', '🎓 Tutorial: recruit.', '🎓 Tutorial: quest.', '🎓 Tutorial: shop.']],
    ];
    for (const [file, keys] of perFileMustTranslate) {
      for (const k of keys) {
        const probe = k.replace('{0}', 'X').replace('{1}', '2').replace('{2}', '3');
        expect(hasTranslation(probe), `${file}: untranslated "${k}"`).toBe(true);
      }
    }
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
