import { describe, expect, it } from 'vitest';
import { autoSpend, createCompanion, temperament } from '../../src/build';
import { createCharacter, learnTalent, ringOpen, spendPoint } from '../../src/character';
import { BUILDS, TEMPERAMENT_ORDER, type Temperament } from '../../src/data/builds';
import { CLASS_IDS, CLASSES, MAX_LEVEL } from '../../src/data/classes';
import { STAT_IDS } from '../../src/data/stats';
import { ABILITIES, coneCost, coneRoot, coneTalents, HEX, hexDistance, TALENT_IDS, TALENTS } from '../../src/data/talents';
import { seededRng } from '../../src/gear';
import { readSave } from '../../src/saves';
import { newGame } from '../../src/state';
import type { AttrId, Character, ClassId } from '../../src/types';

// Exact transcription of DES-75 from DESIGN/finalized_design.md (60 rows).
const DES75: Record<string, { temperament: Temperament | null; stats: AttrId[]; synergies: string[]; needs: string[] }> = {
  roadRage: { temperament: 'attack', stats: ['audacity', 'thickSkin'], synergies: ['suvEnergy', 'leadedFuel', 'honkReflex', 'fakeReceipt'], needs: [] },
  doubleParking: { temperament: 'resistance', stats: ['thickSkin'], synergies: ['bullBar', 'securityTagTrap', 'blockedReported', 'ratiod'], needs: [] },
  bullBar: { temperament: 'resistance', stats: ['thickSkin'], synergies: ['doubleParking', 'wellActually', 'commentWar'], needs: [] },
  towTruck: { temperament: 'disruption', stats: ['audacity'], synergies: ['leadedFuel', 'nameDropper'], needs: [] },
  insuranceFraud: { temperament: 'resistance', stats: ['thickSkin'], synergies: ['placebo', 'touchGrass'], needs: [] },
  suvEnergy: { temperament: 'resistance', stats: ['thickSkin'], synergies: ['roadRage', 'karaoke'], needs: [] },
  leadedFuel: { temperament: 'attack', stats: ['audacity'], synergies: ['roadRage', 'towTruck', 'hornBlast', 'rushHour', 'unexpectedItem', 'skipQueue', 'cartRam', 'clearanceSale', 'firstAidKit'], needs: [] },
  hornBlast: { temperament: 'attack', stats: ['audacity'], synergies: ['leadedFuel', 'nameDropper', 'calendarInvite'], needs: [] },
  rushHour: { temperament: 'attack', stats: ['audacity'], synergies: ['leadedFuel'], needs: [] },
  honkReflex: { temperament: 'attack', stats: ['audacity'], synergies: ['roadRage', 'cartRam'], needs: [] },
  unexpectedItem: { temperament: 'attack', stats: ['audacity'], synergies: ['leadedFuel', 'fiveFinger'], needs: [] },
  skipQueue: { temperament: 'attack', stats: ['audacity'], synergies: ['leadedFuel', 'fakeReceipt'], needs: [] },
  cartRam: { temperament: 'attack', stats: ['reflexes'], synergies: ['leadedFuel', 'honkReflex', 'fakeReceipt'], needs: [] },
  clearanceSale: { temperament: 'attack', stats: ['reflexes'], synergies: ['leadedFuel'], needs: [] },
  fakeReceipt: { temperament: 'attack', stats: ['reflexes'], synergies: ['roadRage', 'skipQueue', 'cartRam', 'hoodieUp'], needs: [] },
  loyaltyCard: { temperament: 'support', stats: [], synergies: [], needs: [] },
  priceTagSwap: { temperament: 'support', stats: [], synergies: ['regularCustomer'], needs: [] },
  fiveFinger: { temperament: 'support', stats: [], synergies: ['unexpectedItem'], needs: ['unexpectedItem'] },
  hoodieUp: { temperament: 'resistance', stats: ['reflexes'], synergies: ['fakeReceipt'], needs: [] },
  securityTagTrap: { temperament: 'disruption', stats: [], synergies: ['doubleParking', 'wellActually', 'commentWar'], needs: [] },
  takeTwo: { temperament: 'healing', stats: ['streetSmarts'], synergies: ['expiredPrescription'], needs: [] },
  handSanitizer: { temperament: 'healing', stats: [], synergies: [], needs: [] },
  firstAidKit: { temperament: 'attack', stats: ['streetSmarts'], synergies: ['leadedFuel', 'expiredPrescription'], needs: [] },
  sideEffects: { temperament: 'disruption', stats: ['streetSmarts'], synergies: ['calendarInvite', 'keyboardShortcuts', 'pivotTable'], needs: [] },
  walkItOff: { temperament: 'healing', stats: ['thickSkin'], synergies: [], needs: [] },
  expiredPrescription: { temperament: 'healing', stats: ['streetSmarts'], synergies: ['takeTwo', 'firstAidKit', 'groupPharmacy', 'happyHour', 'toast'], needs: ['takeTwo', 'groupPharmacy', 'toast', 'firstAidKit', 'happyHour'] },
  readsLeaflet: { temperament: 'support', stats: ['streetSmarts'], synergies: [], needs: [] },
  groupPharmacy: { temperament: 'healing', stats: ['streetSmarts'], synergies: ['expiredPrescription', 'macroEnabled'], needs: [] },
  pharmacyPoints: { temperament: 'healing', stats: [], synergies: [], needs: [] },
  placebo: { temperament: 'resistance', stats: ['thickSkin'], synergies: ['insuranceFraud', 'touchGrass'], needs: [] },
  happyHour: { temperament: 'support', stats: ['streetSmarts'], synergies: ['expiredPrescription', 'bottomlessSpritz'], needs: [] },
  leftOnRead: { temperament: 'attack', stats: ['smallTalk'], synergies: ['keyboardShortcuts', 'pivotTable'], needs: [] },
  bottomlessSpritz: { temperament: 'support', stats: [], synergies: ['happyHour', 'toast', 'karaoke'], needs: ['happyHour', 'toast', 'karaoke'] },
  toast: { temperament: 'healing', stats: ['streetSmarts'], synergies: ['expiredPrescription', 'bottomlessSpritz'], needs: [] },
  karaoke: { temperament: 'support', stats: ['audacity', 'thickSkin'], synergies: ['suvEnergy', 'bottomlessSpritz', 'macroEnabled'], needs: [] },
  regularCustomer: { temperament: 'support', stats: [], synergies: ['priceTagSwap'], needs: [] },
  lifeOfParty: { temperament: null, stats: [], synergies: [], needs: [] },
  anecdote: { temperament: 'disruption', stats: ['smallTalk'], synergies: ['nameDropper'], needs: [] },
  nameDropper: { temperament: 'disruption', stats: ['smallTalk'], synergies: ['towTruck', 'hornBlast', 'anecdote', 'circularRef', 'mandatoryMeeting'], needs: ['anecdote', 'towTruck', 'hornBlast', 'circularRef', 'mandatoryMeeting'] },
  compliment: { temperament: 'attack', stats: ['smallTalk'], synergies: ['calendarInvite', 'keyboardShortcuts', 'pivotTable'], needs: [] },
  vlookup: { temperament: 'attack', stats: ['bureaucratese'], synergies: ['calendarInvite', 'keyboardShortcuts', 'pivotTable'], needs: [] },
  perMyLastEmail: { temperament: 'disruption', stats: ['bureaucratese'], synergies: ['calendarInvite', 'keyboardShortcuts', 'pivotTable'], needs: [] },
  circularRef: { temperament: 'disruption', stats: ['smallTalk'], synergies: ['nameDropper', 'calendarInvite'], needs: [] },
  mandatoryMeeting: { temperament: 'disruption', stats: ['smallTalk'], synergies: ['nameDropper', 'macroEnabled'], needs: [] },
  calendarInvite: { temperament: 'disruption', stats: [], synergies: ['hornBlast', 'sideEffects', 'compliment', 'vlookup', 'perMyLastEmail', 'circularRef', 'source', 'doxxing'], needs: ['vlookup', 'perMyLastEmail', 'circularRef', 'source', 'doxxing', 'sideEffects', 'hornBlast', 'compliment'] },
  outOfOffice: { temperament: 'resistance', stats: [], synergies: [], needs: [] },
  keyboardShortcuts: { temperament: 'attack', stats: ['bureaucratese'], synergies: ['sideEffects', 'leftOnRead', 'compliment', 'vlookup', 'perMyLastEmail', 'replyAll', 'wellActually', 'source', 'wallOfText'], needs: ['vlookup', 'perMyLastEmail', 'replyAll', 'leftOnRead', 'compliment', 'sideEffects', 'wellActually', 'source', 'wallOfText'] },
  pivotTable: { temperament: 'attack', stats: ['bureaucratese'], synergies: ['sideEffects', 'leftOnRead', 'compliment', 'vlookup', 'perMyLastEmail', 'replyAll', 'wellActually', 'source', 'wallOfText'], needs: ['vlookup', 'perMyLastEmail', 'replyAll', 'leftOnRead', 'compliment', 'sideEffects', 'wellActually', 'source', 'wallOfText'] },
  replyAll: { temperament: 'attack', stats: ['bureaucratese'], synergies: ['keyboardShortcuts', 'pivotTable', 'macroEnabled'], needs: [] },
  macroEnabled: { temperament: 'attack', stats: [], synergies: ['groupPharmacy', 'karaoke', 'mandatoryMeeting', 'replyAll'], needs: [] },
  wellActually: { temperament: 'resistance', stats: ['thickSkin'], synergies: ['bullBar', 'securityTagTrap', 'keyboardShortcuts', 'pivotTable', 'commentWar', 'blockedReported', 'ratiod'], needs: [] },
  source: { temperament: 'disruption', stats: ['bureaucratese'], synergies: ['calendarInvite', 'keyboardShortcuts', 'pivotTable'], needs: [] },
  wallOfText: { temperament: 'attack', stats: ['bureaucratese'], synergies: ['keyboardShortcuts', 'pivotTable'], needs: [] },
  commentWar: { temperament: 'resistance', stats: ['thickSkin'], synergies: ['bullBar', 'securityTagTrap', 'wellActually', 'blockedReported', 'ratiod'], needs: [] },
  doxxing: { temperament: 'disruption', stats: [], synergies: ['calendarInvite'], needs: [] },
  blockedReported: { temperament: 'resistance', stats: ['thickSkin'], synergies: ['doubleParking', 'wellActually', 'commentWar'], needs: [] },
  neverWrong: { temperament: 'resistance', stats: [], synergies: [], needs: [] },
  touchGrass: { temperament: 'resistance', stats: ['thickSkin'], synergies: ['insuranceFraud', 'placebo'], needs: [] },
  ratiod: { temperament: 'resistance', stats: ['thickSkin'], synergies: ['doubleParking', 'wellActually', 'commentWar'], needs: [] },
  anonymous: { temperament: null, stats: [], synergies: [], needs: [] },
};

function pickWeightedIndex(weights: number[], rng: () => number): number {
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i];
    if (r < 0) return i;
  }
  return weights.length - 1;
}

// Independent reference implementation of DES-76 used to verify exact weights and thresholds.
function refPickTalent(c: Character, taken: string[]): string | null {
  const root = coneRoot(c.classId).id;
  const ptsByClass: Record<string, number> = {};
  let totalPts = 0;
  let secondClass: ClassId | null = null;
  for (const tid of taken) {
    const def = TALENTS[tid];
    const cost = tid === root ? 1 : (coneCost(c.classId, def.cone) ?? 99);
    ptsByClass[def.cone] = (ptsByClass[def.cone] ?? 0) + cost;
    totalPts += cost;
    if (!secondClass && def.cone !== c.classId) secondClass = def.cone;
  }
  const remaining = 12 - totalPts;
  const takenSet = new Set(taken);
  const cands = TALENT_IDS.filter((id) => {
    if (takenSet.has(id)) return false;
    const row = DES75[id];
    if (row.temperament === null) return false;
    const def = TALENTS[id];
    const cost = coneCost(c.classId, def.cone);
    if (cost === null || cost > remaining) return false;
    if (!ringOpen({ ...c, talents: taken }, def.cone, def.ring)) return false;
    if (row.needs.length > 0 && !row.needs.some((n) => takenSet.has(n))) return false;
    return true;
  });
  if (cands.length === 0) return null;

  const candClasses = HEX.filter((cl) => cands.some((id) => TALENTS[id].cone === cl));
  const ownPts = ptsByClass[c.classId] ?? 0;
  let clsWeights: number[];
  if (!secondClass) {
    clsWeights = candClasses.map((cl) => (cl === c.classId ? 40 * ownPts : hexDistance(c.classId, cl) === 1 ? 3 : 0.75));
  } else {
    const secPts = ptsByClass[secondClass] ?? 0;
    const T = ownPts + secPts + 2;
    const others = candClasses.filter((cl) => cl !== c.classId && cl !== secondClass).length;
    clsWeights = candClasses.map((cl) => {
      if (cl === c.classId) return (99 * ownPts) / T;
      if (cl === secondClass) return (99 * (secPts + 2)) / T;
      return others > 0 ? 1 / others : 0;
    });
  }

  const rng = seededRng(`build|${c.id}|talent|${taken.length}`);
  const chosenClass = candClasses[pickWeightedIndex(clsWeights, rng)];
  const classCands = cands.filter((id) => TALENTS[id].cone === chosenClass);
  const rings = [...new Set(classCands.map((id) => TALENTS[id].ring))].sort((a, b) => b - a);
  const ringWeights = rings.map((_, i) => (i === 0 ? 65 : i === 1 ? 25 : 10 / (rings.length - 2)));
  const chosenRing = rings[pickWeightedIndex(ringWeights, rng)];
  const ringCands = classCands.filter((id) => TALENTS[id].ring === chosenRing);

  const temp = temperament(c);
  const baseAttrs = CLASSES[c.classId].attrs;
  const top2 = new Set([...STAT_IDS].sort((a, b) => baseAttrs[b] - baseAttrs[a]).slice(0, 2));
  const dmgAbilities = taken.map((id) => ABILITIES[id]).filter((a) => a && a.type);

  const tWeights = ringCands.map((id) => {
    const row = DES75[id];
    let w = 1;
    if (row.temperament === temp) w *= 2;
    const synCount = row.synergies.filter((syn) => takenSet.has(syn)).length;
    if (synCount >= 2) w *= 2.25;
    else if (synCount === 1) w *= 1.5;
    if (row.stats.some((st) => top2.has(st))) w *= 1.5;
    const ab = ABILITIES[id];
    if (ab && ab.type) {
      if (dmgAbilities.length === 0) w *= 3;
      else if (dmgAbilities.some((d) => d.type === ab.type && d.target === ab.target)) w *= 0.6;
    }
    return w;
  });
  return ringCands[pickWeightedIndex(tWeights, rng)];
}

function refStatWeights(c: Character, k: number): number[] {
  const path = [...c.talents];
  while (true) {
    const next = refPickTalent(c, path);
    if (!next) break;
    path.push(next);
  }
  const root = coneRoot(c.classId).id;
  let spent = 0;
  const targetLv = 2 + Math.floor(k / 2);
  const current: string[] = [];
  const nextTalents: string[] = [];
  for (const tid of path) {
    const def = TALENTS[tid];
    const lv = tid === root ? 1 : 3 * (spent + (coneCost(c.classId, def.cone) ?? 0));
    if (tid !== root) spent += coneCost(c.classId, def.cone) ?? 0;
    if (lv <= targetLv) current.push(tid);
    else if (nextTalents.length < 2) nextTalents.push(tid);
  }

  const baseAttrs = CLASSES[c.classId].attrs;
  const ranked = [...STAT_IDS].sort((a, b) => baseAttrs[b] - baseAttrs[a]);
  const w: Record<AttrId, number> = {
    audacity: 0.3,
    reflexes: 0.3,
    streetSmarts: 0.3,
    thickSkin: 0.3,
    bureaucratese: 0.3,
    smallTalk: 0.3,
  };
  w[ranked[0]] = 4;
  w[ranked[1]] = 3;
  w[ranked[2]] = 1;

  for (const tid of current) for (const st of DES75[tid].stats) w[st] += 1;
  for (const tid of nextTalents) for (const st of DES75[tid].stats) w[st] += 0.5;

  let caff = 0;
  let pat = 0;
  let dig = 0;
  const addCosts = (tid: string, mult: number) => {
    const ab = ABILITIES[tid];
    if (!ab) return;
    if (ab.cost.caffeine) caff += ab.cost.caffeine * mult;
    if (ab.cost.patience) pat += ab.cost.patience * mult;
    if (ab.cost.dignity || ab.cost.dignityPct) dig += 10 * mult;
  };
  for (const tid of current) addCosts(tid, 1);
  for (const tid of nextTalents) addCosts(tid, 0.5);
  const sumCost = caff + pat + dig;
  if (sumCost > 0) {
    w.audacity += (2 * caff) / sumCost;
    w.streetSmarts += (2 * pat) / sumCost;
    w.thickSkin += (2 * dig) / sumCost;
  }

  if (c.attrs.reflexes >= 40) w.reflexes *= 0.3;
  if (c.attrs.thickSkin >= 32) w.thickSkin *= 0.3;
  if (c.attrs.bureaucratese >= 25) w.bureaucratese *= 0.3;
  return STAT_IDS.map((id) => w[id]);
}

describe('DES-75 data/builds.ts', () => {
  it('matches every single one of the 60 rows of DES-75 identically', () => {
    expect(TALENT_IDS).toHaveLength(60);
    expect(Object.keys(DES75).sort()).toEqual([...TALENT_IDS].sort());
    expect(Object.keys(BUILDS).sort()).toEqual([...TALENT_IDS].sort());

    const talentSet = new Set(TALENT_IDS);
    const statSet = new Set<string>(STAT_IDS);
    const tempSet = new Set<string>(TEMPERAMENT_ORDER);

    for (const id of TALENT_IDS) {
      const actual = BUILDS[id];
      const expected = DES75[id];
      expect(actual.temperament, `${id} temperament`).toBe(expected.temperament);
      expect(actual.temperament === null || tempSet.has(actual.temperament)).toBe(true);
      expect([...actual.stats].sort(), `${id} stats`).toEqual([...expected.stats].sort());
      expect([...actual.synergies].sort(), `${id} synergies`).toEqual([...expected.synergies].sort());
      expect([...actual.needs].sort(), `${id} needs`).toEqual([...expected.needs].sort());
      for (const s of actual.stats) expect(statSet.has(s)).toBe(true);
      for (const syn of actual.synergies) {
        expect(talentSet.has(syn)).toBe(true);
        expect(syn).not.toBe(id);
      }
      for (const need of actual.needs) expect(talentSet.has(need)).toBe(true);
    }
  });

  it('has symmetric synergies (A names B => B names A)', () => {
    for (const id of TALENT_IDS) {
      for (const syn of BUILDS[id].synergies) {
        expect(BUILDS[syn].synergies, `${syn} should list ${id}`).toContain(id);
      }
    }
  });

  it('marks only lifeOfParty and anonymous as never chosen by a build', () => {
    const nullTemps = TALENT_IDS.filter((id) => BUILDS[id].temperament === null).sort();
    expect(nullTemps).toEqual(['anonymous', 'lifeOfParty']);
  });
});

describe('DES-76 hidden build & INV-27', () => {
  it('INV-27: 100 companions per class match across born@33 vs grown level-by-level, repeated manual choices, and save round-trip', () => {
    for (const classId of CLASS_IDS) {
      for (let i = 0; i < 100; i++) {
        const id = `inv27-${classId}-${i}`;

        const born33 = createCharacter('Test', classId, MAX_LEVEL);
        born33.id = id;
        autoSpend(born33);

        const grown = createCharacter('Test', classId, 1);
        grown.id = id;
        for (let lv = 2; lv <= MAX_LEVEL; lv++) {
          grown.level = lv;
          grown.statPoints += 2;
          if (lv % 3 === 0) grown.talentPoints += 1;
          autoSpend(grown);
        }
        expect(grown.attrs).toEqual(born33.attrs);
        expect(grown.talents).toEqual(born33.talents);
        expect(grown.statPoints).toBe(born33.statPoints);
        expect(grown.talentPoints).toBe(born33.talentPoints);

        const manualA = createCharacter('Test', classId, MAX_LEVEL);
        manualA.id = id;
        const manualB = createCharacter('Test', classId, MAX_LEVEL);
        manualB.id = id;
        const pickAttr = STAT_IDS[i % STAT_IDS.length];
        const ring2 = coneTalents(classId).find((t) => t.ring === 2)!;
        for (const m of [manualA, manualB]) {
          spendPoint(m, pickAttr);
          learnTalent(m, ring2.id);
          autoSpend(m);
        }
        expect(manualA.attrs).toEqual(manualB.attrs);
        expect(manualA.talents).toEqual(manualB.talents);

        const mid = createCharacter('Test', classId, 9);
        mid.id = id;
        autoSpend(mid);
        const s = newGame('Hero', classId);
        s.companions = [mid];
        const loaded = readSave(JSON.stringify(s));
        expect(loaded.outcome).toBe('ok');
        if (loaded.outcome !== 'ok') return;
        const afterReload = loaded.state.companions[0];

        mid.level = 18;
        mid.statPoints += 18;
        mid.talentPoints += 3;
        autoSpend(mid);

        afterReload.level = 18;
        afterReload.statPoints += 18;
        afterReload.talentPoints += 3;
        autoSpend(afterReload);

        expect(afterReload.attrs).toEqual(mid.attrs);
        expect(afterReload.talents).toEqual(mid.talents);
      }
    }
  }, 30_000);

  it('matches hand-computed temperament roll and talent roll weights (DES-76)', () => {
    const c = createCharacter('Bob', 'barbarian', 3);
    c.id = 'hand-barb-1';
    const expectedTempWeights = [5, 4, 0, 0, 1];
    const tRng = seededRng(`build|${c.id}|temperament`);
    const expectedTemp = TEMPERAMENT_ORDER[pickWeightedIndex(expectedTempWeights, tRng)];
    expect(temperament(c)).toBe(expectedTemp);

    const expected = refPickTalent(c, ['roadRage'])!;
    c.statPoints = 0;
    c.talentPoints = 2;
    autoSpend(c);
    expect(c.talents[1]).toBe(expected);
  });

  it('matches every DES-76 talent/class/ring/stat weight, threshold, needs, and exclusion across deterministic suites', () => {
    // Broad cross-class verification against independent DES-76 reference implementation:
    // covers second class (+2), rings (65/25/10), temperament (x2), synergies (x1.5 / x2.25),
    // top-two stats (x1.5), first damage ability (x3), twin ability (x0.6), needs,
    // never-chosen talents (lifeOfParty/anonymous), stat weights (4/3/1/0.3), next talents (+0.5),
    // resource cost part (+2 with dignity=10), and thresholds (reflexes 40, thickSkin 32, bureaucratese 25).
    for (const classId of CLASS_IDS) {
      for (let i = 0; i < 60; i++) {
        const c = createCharacter('Ref', classId, 18);
        c.id = `des76-ref-${classId}-${i}`;
        c.statPoints = 0;
        c.talentPoints = 8;
        const expectedTalents = [...c.talents];
        while (true) {
          const next = refPickTalent(c, expectedTalents);
          if (!next) break;
          const cost = coneCost(classId, TALENTS[next].cone)!;
          if (cost > c.talentPoints) break;
          expectedTalents.push(next);
          c.talentPoints -= cost;
        }
        c.talentPoints = 8;
        autoSpend(c);
        expect(c.talents, `talents ${c.id}`).toEqual(expectedTalents);
        expect(c.talents).not.toContain('lifeOfParty');
        expect(c.talents).not.toContain('anonymous');
      }
    }

    // Stat roll verification across all 6 classes, including near/at thresholds.
    for (const classId of CLASS_IDS) {
      for (let i = 0; i < 40; i++) {
        const c = createCharacter('StatRef', classId, 12);
        c.id = `des76-stat-${classId}-${i}`;
        if (i % 4 === 0) c.attrs.reflexes = 39;
        if (i % 4 === 1) c.attrs.reflexes = 40;
        if (i % 4 === 2) c.attrs.thickSkin = 32;
        if (i % 4 === 3) c.attrs.bureaucratese = 25;
        c.talentPoints = 0;
        c.statPoints = 6;
        const baseSum = STAT_IDS.reduce((a, id) => a + CLASSES[classId].attrs[id], 0);
        const expectedAttrs = { ...c.attrs };
        const sim: Character = { ...c, attrs: expectedAttrs };
        for (let step = 0; step < 6; step++) {
          const k = STAT_IDS.reduce((a, id) => a + expectedAttrs[id], 0) - baseSum;
          const w = refStatWeights(sim, k);
          const pick = STAT_IDS[pickWeightedIndex(w, seededRng(`build|${c.id}|stat|${k}`))];
          expectedAttrs[pick]++;
        }
        autoSpend(c);
        expect(c.attrs, `stats ${c.id}`).toEqual(expectedAttrs);
      }
    }
  }, 30_000);

  it('saves a single talent point when the next chosen talent costs 2', () => {
    let found = false;
    for (let i = 0; i < 500; i++) {
      const c = createCompanion('Saver', 'barbarian', 3);
      c.id = `save-test-${i}`;
      c.attrs = { ...CLASSES.barbarian.attrs };
      c.talents = [coneRoot('barbarian').id];
      c.statPoints = 0;
      c.talentPoints = 1;
      autoSpend(c);
      if (c.talentPoints === 1 && c.talents.length === 1) {
        found = true;
        c.talentPoints = 2;
        const spent = autoSpend(c);
        expect(spent).toBe(true);
        expect(c.talentPoints).toBe(0);
        expect(c.talents.length).toBe(2);
        const added = TALENTS[c.talents[1]];
        expect(coneCost('barbarian', added.cone)).toBe(2);
        break;
      }
    }
    expect(found).toBe(true);
  });

  it('returns false from autoSpend when nothing can be spent', () => {
    const c = createCompanion('Idle', 'cleric', 1);
    c.statPoints = 0;
    c.talentPoints = 0;
    const before = { attrs: { ...c.attrs }, talents: [...c.talents] };
    expect(autoSpend(c)).toBe(false);
    expect(c.attrs).toEqual(before.attrs);
    expect(c.talents).toEqual(before.talents);
  });

  it('stat weights obey DES-76 threshold penalty (reflexes>=40, thickSkin>=32, bureaucratese>=25)', () => {
    const c: Character = createCharacter('Cap', 'rogue', 3);
    c.id = 'cap-test-1';
    c.attrs.reflexes = 40;
    c.attrs.thickSkin = 32;
    c.attrs.bureaucratese = 25;
    c.statPoints = 10;
    c.talentPoints = 0;
    const before = { ...c.attrs };
    expect(autoSpend(c)).toBe(true);
    const totalSpent = STAT_IDS.reduce((a: number, id: AttrId) => a + (c.attrs[id] - before[id]), 0);
    expect(totalSpent).toBe(10);
    expect(c.attrs.audacity).toBeGreaterThan(before.audacity);
  });
});
