import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { init, readSave } from '../../src/saves';
import { newGame, SAVE_VERSION } from '../../src/state';
import v10Raw from '../saves/v10.json?raw';

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear() { map.clear(); },
    getItem(k: string) { return map.has(k) ? map.get(k)! : null; },
    key(i: number) { return [...map.keys()][i] ?? null; },
    removeItem(k: string) { map.delete(k); },
    setItem(k: string, v: string) { map.set(k, String(v)); },
  };
}

function makeEnvelope(text: string) {
  return JSON.stringify({
    format: 1,
    reason: 'day',
    seq: 1,
    savedAt: Date.now(),
    day: '2026-06-15',
    build: 'dev',
    hero: null,
    text,
  });
}

function makeValidDoc() {
  return newGame('Aldo', 'warrior');
}

describe('readSave (DES-7, DES-11, DES-50)', () => {
  let mem: Storage;
  beforeEach(() => {
    mem = makeMemoryStorage();
    vi.stubGlobal('localStorage', mem);
    init('dev');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns each DES-7 outcome from both raw document and envelope', () => {
    const okDoc = JSON.stringify(makeValidDoc());
    const newerDoc = JSON.stringify({ ...makeValidDoc(), version: SAVE_VERSION + 1 });
    const outdatedDoc = JSON.stringify({ ...makeValidDoc(), version: 1 });
    const noVersionDoc = JSON.stringify({ player: makeValidDoc().player, coins: 0 });
    const brokenDoc = '{not json';

    for (const wrap of [(t: string) => t, makeEnvelope]) {
      expect(readSave(wrap(okDoc)).outcome).toBe('ok');
      expect(readSave(wrap(newerDoc)).outcome).toBe('newer');
      expect(readSave(wrap(outdatedDoc)).outcome).toBe('outdated');
      expect(readSave(wrap(noVersionDoc)).outcome).toBe('outdated');
      expect(readSave(wrap(brokenDoc)).outcome).toBe('unreadable');
    }
  });

  it('returns unreadable for missing/invalid DES-7 required fields', () => {
    const base = makeValidDoc();
    expect(readSave(JSON.stringify({ ...base, player: { ...base.player, id: '' } })).outcome).toBe('unreadable');
    expect(readSave(JSON.stringify({ ...base, player: { ...base.player, classId: 'ninja' } })).outcome).toBe('unreadable');
    expect(readSave(JSON.stringify({ ...base, player: { ...base.player, level: 0 } })).outcome).toBe('unreadable');
    expect(readSave(JSON.stringify({ ...base, player: { ...base.player, level: 34 } })).outcome).toBe('unreadable');
    expect(readSave(JSON.stringify({ ...base, player: { ...base.player, cur: { dignity: null, caffeine: 1, patience: 1 } } })).outcome).toBe('unreadable');
    expect(readSave(JSON.stringify({ ...base, coins: -5 })).outcome).toBe('unreadable');
    expect(readSave(JSON.stringify({ ...base, companions: 'nope' })).outcome).toBe('unreadable');
    expect(readSave(JSON.stringify({ ...base, gear: {} })).outcome).toBe('unreadable');
    expect(readSave(JSON.stringify({ ...base, quests: 123 })).outcome).toBe('unreadable');
    expect(readSave(JSON.stringify({ ...base, version: '11' })).outcome).toBe('unreadable');
  });

  it('never throws and never writes to storage', () => {
    const setSpy = vi.spyOn(mem, 'setItem');
    const rmSpy = vi.spyOn(mem, 'removeItem');

    expect(() => readSave('')).not.toThrow();
    expect(() => readSave('null')).not.toThrow();
    expect(() => readSave('[]')).not.toThrow();
    expect(readSave(v10Raw).outcome).toBe('ok');

    expect(setSpy).not.toHaveBeenCalled();
    expect(rmSpy).not.toHaveBeenCalled();
    setSpy.mockRestore();
    rmSpy.mockRestore();
  });

  it('migrates v10.json keeping existing fields equal (except version) and adding v11 defaults', () => {
    const orig = JSON.parse(v10Raw);
    const res = readSave(v10Raw);
    expect(res.outcome).toBe('ok');
    if (res.outcome !== 'ok') return;

    expect(res.battleDropped).toBe(false);
    expect(res.state.version).toBe(SAVE_VERSION);
    expect(res.state.savedAt).toBe(Date.now());
    expect(res.state.battle).toBeNull();
    expect(res.state.companions).toEqual(orig.companions);
    expect(res.state.reserve).toEqual(orig.reserve);

    const { version: _v1, savedAt: _sa, battle: _b, ...restNew } = res.state;
    const { version: _v0, ...restOrig } = orig;
    expect(restNew).toEqual(restOrig);
  });

  it('strips non-existent talents on migration without returning points (DES-11)', () => {
    const orig = JSON.parse(v10Raw);
    const beforePts = orig.player.talentPoints;
    const origTalents = orig.player.talents.slice();
    orig.player.talents.push('nonExistentTalent');

    const res = readSave(JSON.stringify(orig));
    expect(res.outcome).toBe('ok');
    if (res.outcome !== 'ok') return;

    expect(res.state.player.talents).toEqual(origTalents);
    expect(res.state.player.talentPoints).toBe(beforePts);
  });

  it('keeps companions identical on v10 -> v11 migration', () => {
    const orig = JSON.parse(v10Raw);
    orig.companions[0].statPoints = 4;
    orig.companions[0].talentPoints = 1;
    const res = readSave(JSON.stringify(orig));
    expect(res.outcome).toBe('ok');
    if (res.outcome !== 'ok') return;
    expect(res.state.companions[0].statPoints).toBe(4);
    expect(res.state.companions[0].talentPoints).toBe(1);
    expect(res.state.companions[0].talents).toEqual(orig.companions[0].talents);
  });

  // DES-50 rows
  it('DES-50: rejects payloads larger than 5 MB before parsing', () => {
    const huge = ' '.repeat(5 * 1024 * 1024 + 1) + '{}';
    const parseSpy = vi.spyOn(JSON, 'parse');
    expect(readSave(huge).outcome).toBe('unreadable');
    expect(parseSpy).not.toHaveBeenCalled();
    parseSpy.mockRestore();
  });

  it('DES-50: strips __proto__, constructor, and prototype at every level', () => {
    const raw = JSON.stringify(makeValidDoc()).replace(
      '{"version":',
      '{"__proto__":{"polluted":true},"constructor":{"bad":1},"prototype":{"bad":2},"version":',
    );
    const res = readSave(raw);
    expect(res.outcome).toBe('ok');
    if (res.outcome !== 'ok') return;
    expect(Object.prototype.hasOwnProperty.call(res.state, '__proto__')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(res.state, 'constructor')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(res.state, 'prototype')).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('DES-50: rejects unknown classId, unique, talent (on v11), gear base/rarity/affix, quest kind/enemyId, place type, campaign act/step', () => {
    const base = makeValidDoc();

    const badUnique = structuredClone(base);
    badUnique.companions.push({ ...structuredClone(base.player), id: 'c-uniq', unique: 'noSuchUnique' });
    expect(readSave(JSON.stringify(badUnique)).outcome).toBe('unreadable');

    const badTalent = structuredClone(base);
    badTalent.player.talents = [...badTalent.player.talents, 'noSuchTalent'];
    expect(readSave(JSON.stringify(badTalent)).outcome).toBe('unreadable');

    const badGearBase = structuredClone(base);
    badGearBase.gear.push({ uid: 'g1', base: 'laserSword', rarity: 'standard', ilvl: 1, affixes: [] });
    expect(readSave(JSON.stringify(badGearBase)).outcome).toBe('unreadable');

    const badGearRarity = structuredClone(base);
    badGearRarity.gear.push({ uid: 'g1', base: 'broom', rarity: 'mythic' as any, ilvl: 1, affixes: [] });
    expect(readSave(JSON.stringify(badGearRarity)).outcome).toBe('unreadable');

    const badGearAffix = structuredClone(base);
    badGearAffix.gear.push({ uid: 'g1', base: 'broom', rarity: 'brand', ilvl: 1, affixes: ['noAffix' as any] });
    expect(readSave(JSON.stringify(badGearAffix)).outcome).toBe('unreadable');

    const badQuest = structuredClone(base);
    badQuest.quests.push({ id: 'q1', kind: 'nope' as any, title: 'T', text: 'T', rewardCoins: 1, rewardXp: 1, done: false });
    expect(readSave(JSON.stringify(badQuest)).outcome).toBe('unreadable');

    const badQuestEnemy = structuredClone(base);
    badQuestEnemy.quests.push({ id: 'q1', kind: 'pestControl', enemyId: 'dragon', title: 'T', text: 'T', rewardCoins: 1, rewardXp: 1, done: false });
    expect(readSave(JSON.stringify(badQuestEnemy)).outcome).toBe('unreadable');

    const badAct = structuredClone(base);
    badAct.campaign.act = 99;
    expect(readSave(JSON.stringify(badAct)).outcome).toBe('unreadable');

    const badStep = structuredClone(base);
    badStep.campaign.step = 99;
    expect(readSave(JSON.stringify(badStep)).outcome).toBe('unreadable');

    const badPlace = structuredClone(base);
    badPlace.tutorial.places.push({ id: 'p1', name: 'X', type: 'casino' as any, lat: 45, lon: 9 });
    expect(readSave(JSON.stringify(badPlace)).outcome).toBe('unreadable');
  });

  it('DES-50: drops unknown/invalid inventory entries', () => {
    const base = makeValidDoc();
    base.inventory = { espresso: 2, fakeItem: 5, croissant: 0 };
    const res = readSave(JSON.stringify(base));
    expect(res.outcome).toBe('ok');
    if (res.outcome !== 'ok') return;
    expect(res.state.inventory).toEqual({ espresso: 2 });
  });

  it('DES-50: drops invalid spawns and zones', () => {
    const base = makeValidDoc();
    base.spawns = [
      { id: 's-ok', lat: 45, lon: 9, enemies: [{ id: 'pigeon', level: 1 }], expires: Date.now() + 1000 },
      { id: 's-bad-enemy', lat: 45, lon: 9, enemies: [{ id: 'nope', level: 1 }], expires: Date.now() + 1000 },
      { id: 's-bad-coord', lat: 200, lon: 9, enemies: [{ id: 'pigeon', level: 1 }], expires: Date.now() + 1000 },
    ];
    base.zones.list = [
      { id: 'z-bad', name: 'Bad', theme: 'noTheme', lat: 45, lon: 9, found: false, wave: 0, cleared: false },
    ];
    const res = readSave(JSON.stringify(base));
    expect(res.outcome).toBe('ok');
    if (res.outcome !== 'ok') return;
    expect(res.state.spawns.map((s) => s.id)).toEqual(['s-ok']);
    expect(res.state.zones.list).toEqual([]);
  });

  it('DES-50: sets invalid lastPos to null and rejects invalid Base coordinates', () => {
    const base = makeValidDoc();
    base.lastPos = { lat: 99, lon: 9 };
    const res = readSave(JSON.stringify(base));
    expect(res.outcome).toBe('ok');
    if (res.outcome === 'ok') expect(res.state.lastPos).toBeNull();

    const badBase = makeValidDoc();
    badBase.base = { lat: 45, lon: 999, setAt: Date.now(), movedAt: null, storage: [] };
    expect(readSave(JSON.stringify(badBase)).outcome).toBe('unreadable');
  });

  it('DES-50: rejects duplicate Character.id, Gear.uid, and Quest.id', () => {
    const base = makeValidDoc();

    const dupChar = structuredClone(base);
    dupChar.companions.push(structuredClone(base.player));
    expect(readSave(JSON.stringify(dupChar)).outcome).toBe('unreadable');

    const dupGear = structuredClone(base);
    dupGear.gear.push({ uid: 'same', base: 'broom', rarity: 'standard', ilvl: 1, affixes: [] });
    dupGear.base = { lat: 45, lon: 9, setAt: Date.now(), movedAt: null, storage: [{ uid: 'same', base: 'broom', rarity: 'standard', ilvl: 1, affixes: [] }] };
    expect(readSave(JSON.stringify(dupGear)).outcome).toBe('unreadable');

    const dupQuest = structuredClone(base);
    dupQuest.quests.push(
      { id: 'q-same', kind: 'patrol', title: 'A', text: 'A', rewardCoins: 1, rewardXp: 1, done: false },
      { id: 'q-same', kind: 'patrol', title: 'B', text: 'B', rewardCoins: 1, rewardXp: 1, done: false },
    );
    expect(readSave(JSON.stringify(dupQuest)).outcome).toBe('unreadable');
  });

  it('DES-11: only companions missing attrs or talents (v2/v3) auto-spend on conversion with DES-76; tavern offers stay stable', () => {
    const base = makeValidDoc();
    // v3 companion missing talents
    const v3Doc = structuredClone(base) as any;
    v3Doc.version = 3;
    const oldComp = {
      id: 'c-old',
      name: 'Oldie',
      classId: 'barbarian',
      level: 6,
      xp: 0,
      cur: { dignity: 100, caffeine: 50, patience: 50 },
      weapon: null,
      accessory: null,
    };
    const offerComp = structuredClone(oldComp);
    offerComp.id = 'c-offer-old';
    v3Doc.companions = [oldComp];
    v3Doc.tavernOffers = {
      t1: { expires: Date.now() + 60_000, companions: [offerComp], quests: [] },
    };

    const r1 = readSave(JSON.stringify(v3Doc));
    const r2 = readSave(JSON.stringify(v3Doc));
    expect(r1.outcome).toBe('ok');
    expect(r2.outcome).toBe('ok');
    if (r1.outcome !== 'ok' || r2.outcome !== 'ok') return;
    // Old companion spent its points deterministically
    expect(r1.state.companions[0].statPoints).toBe(0);
    expect(r1.state.companions[0].talents.length).toBeGreaterThan(1);
    expect(r1.state.companions[0]).toEqual(r2.state.companions[0]);
    // Tavern offer companion spent deterministically and does not change across reads
    expect(r1.state.tavernOffers.t1.companions[0]).toEqual(r2.state.tavernOffers.t1.companions[0]);

    // v10 companion with attrs and talents MUST keep unspent points untouched
    const v10Doc = structuredClone(base) as any;
    v10Doc.version = 10;
    const modernComp = {
      ...structuredClone(base.player),
      id: 'c-modern',
      level: 6,
      statPoints: 10,
      talentPoints: 2,
      talents: ['roadRage'],
      classId: 'barbarian',
    };
    v10Doc.companions = [modernComp];
    v10Doc.tavernOffers = {
      t1: { expires: Date.now() + 60_000, companions: [{ ...structuredClone(modernComp), id: 'c-offer-mod' }], quests: [] },
    };
    const r10 = readSave(JSON.stringify(v10Doc));
    expect(r10.outcome).toBe('ok');
    if (r10.outcome !== 'ok') return;
    expect(r10.state.companions[0].statPoints).toBe(10);
    expect(r10.state.companions[0].talentPoints).toBe(2);
    expect(r10.state.companions[0].talents).toEqual(['roadRage']);
    expect(r10.state.tavernOffers.t1.companions[0].statPoints).toBe(10);
    expect(r10.state.tavernOffers.t1.companions[0].talentPoints).toBe(2);
  });
});
