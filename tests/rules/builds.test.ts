import { describe, expect, it } from 'vitest';
import { autoSpend, createCompanion, temperament } from '../../src/build';
import { createCharacter, learnTalent, spendPoint } from '../../src/character';
import { BUILDS, TEMPERAMENT_ORDER } from '../../src/data/builds';
import { CLASS_IDS, CLASSES, MAX_LEVEL } from '../../src/data/classes';
import { STAT_IDS } from '../../src/data/stats';
import { coneCost, coneRoot, coneTalents, HEX, hexDistance, TALENT_IDS, TALENTS } from '../../src/data/talents';
import { seededRng } from '../../src/gear';
import { readSave } from '../../src/saves';
import { newGame } from '../../src/state';
import type { AttrId, Character, ClassId } from '../../src/types';

function pickWeightedIndex(weights: number[], rng: () => number): number {
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i];
    if (r < 0) return i;
  }
  return weights.length - 1;
}

describe('DES-75 data/builds.ts', () => {
  it('has one row for each of the 60 talents with valid fields and no unknown ids', () => {
    expect(TALENT_IDS).toHaveLength(60);
    expect(Object.keys(BUILDS).sort()).toEqual([...TALENT_IDS].sort());

    const talentSet = new Set(TALENT_IDS);
    const statSet = new Set<string>(STAT_IDS);
    const tempSet = new Set<string>(TEMPERAMENT_ORDER);

    for (const id of TALENT_IDS) {
      const row = BUILDS[id];
      expect(row).toBeDefined();
      expect(row.temperament === null || tempSet.has(row.temperament)).toBe(true);
      for (const s of row.stats) expect(statSet.has(s)).toBe(true);
      for (const syn of row.synergies) {
        expect(talentSet.has(syn)).toBe(true);
        expect(syn).not.toBe(id);
      }
      for (const need of row.needs) {
        expect(talentSet.has(need)).toBe(true);
      }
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

        // Case 1: born at 33 vs grown level-by-level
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

        // Case 2: same manual choices repeated twice give identical future build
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

        // Case 3: saved and reloaded gives identical next choices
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
    // Hand-check temperament for barbarian:
    // attack: roadRage, leadedFuel, hornBlast, rushHour, honkReflex = 5
    // resistance: doubleParking, bullBar, insuranceFraud, suvEnergy = 4
    // healing: 0, support: 0, disruption: towTruck = 1
    const c = createCharacter('Bob', 'barbarian', 3);
    c.id = 'hand-barb-1';
    const expectedTempWeights = [5, 4, 0, 0, 1];
    const tRng = seededRng(`build|${c.id}|temperament`);
    const expectedTemp = TEMPERAMENT_ORDER[pickWeightedIndex(expectedTempWeights, tRng)];
    expect(temperament(c)).toBe(expectedTemp);

    // Hand-check first talent roll for barbarian with only roadRage (cost 1, ownPoints 1)
    const rng = seededRng(`build|${c.id}|talent|1`);
    // Class weights (no second class): own=40*1=40, dist1=3 (rogue, warrior), dist2=0.75 (cleric, wizard), bard=forbidden
    const candClasses: ClassId[] = HEX.filter((cl) => hexDistance('barbarian', cl) <= 2);
    const clsWeights = candClasses.map((cl) => (cl === 'barbarian' ? 40 : hexDistance('barbarian', cl) === 1 ? 3 : 0.75));
    const chosenClass = candClasses[pickWeightedIndex(clsWeights, rng)];
    // Ring weights for chosenClass (ring 1 if other class, ring 2 if barbarian)
    const chosenRing = chosenClass === 'barbarian' ? 2 : 1;
    pickWeightedIndex([65], rng); // consumes roll 2
    if (chosenClass === 'barbarian') {
      // ring 2 candidates: doubleParking, leadedFuel
      const wDouble = 1 * (expectedTemp === 'resistance' ? 2 : 1) * 1 * 1.5; // thickSkin is top2 for barb
      const wLeaded = 1 * (expectedTemp === 'attack' ? 2 : 1) * 1.5 * 1.5; // synergy roadRage, audacity is top2
      const expectedTid = ['doubleParking', 'leadedFuel'][pickWeightedIndex([wDouble, wLeaded], rng)];
      c.statPoints = 0;
      autoSpend(c);
      expect(c.talents).toEqual(['roadRage', expectedTid]);
    } else {
      const expectedTid = coneRoot(chosenClass).id;
      const neededCost = coneCost('barbarian', chosenClass)!;
      c.statPoints = 0;
      if (neededCost === 2) {
        // With only 1 point, a distance-2 choice is saved for later
        c.talentPoints = 1;
        expect(autoSpend(c)).toBe(false);
        expect(c.talents).toEqual(['roadRage']);
        expect(c.talentPoints).toBe(1);
        c.talentPoints = 2;
      }
      autoSpend(c);
      expect(chosenRing).toBe(1);
      expect(c.talents).toEqual(['roadRage', expectedTid]);
    }
  });

  it('saves a single talent point when the next chosen talent costs 2', () => {
    // Search deterministically for a companion whose next talent is distance-2 (cost 2) while having 1 point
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
        // Adding a second point lets them afford the cost-2 talent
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
    // Audacity (unpenalized, #2 starting stat) should receive a noticeable share
    expect(c.attrs.audacity).toBeGreaterThan(before.audacity);
  });
});
