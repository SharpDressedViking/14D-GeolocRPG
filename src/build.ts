import {
  applyUniqueProgress,
  createCharacter,
  learnTalent,
  maxStats,
  ringOpen,
  spendPoint,
} from './character';
import { BUILDS, TEMPERAMENT_ORDER, type Temperament } from './data/builds';
import { CLASSES, MAX_LEVEL } from './data/classes';
import { STAT_IDS } from './data/stats';
import { coneCost, coneRoot, coneTalents, HEX, hexDistance, TALENT_IDS, TALENTS } from './data/talents';
import { EPITHETS, FIRST_NAMES } from './data/text';
import { seededRng } from './gear';
import type { AttrId, Character, ClassId } from './types';
import { pick } from './util';

const TOTAL_BUILD_POINTS = 12; // 11 points (lvl 3..33) + 1 for the own root

function pickWeighted<T>(items: readonly T[], weights: readonly number[], rng: () => number): T {
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < items.length; i++) {
    r -= weights[i];
    if (r < 0) return items[i];
  }
  return items[items.length - 1];
}

function classPoints(c: Character): Record<ClassId, number> {
  const pts: Record<ClassId, number> = {
    barbarian: 0,
    rogue: 0,
    cleric: 0,
    bard: 0,
    wizard: 0,
    warrior: 0,
  };
  for (const id of c.talents) {
    const t = TALENTS[id];
    if (!t) continue;
    const cost = coneCost(c.classId, t.cone);
    if (cost !== null) pts[t.cone] += cost;
  }
  return pts;
}

function secondClassOf(c: Character): ClassId | null {
  for (const id of c.talents) {
    const t = TALENTS[id];
    if (t && t.cone !== c.classId) return t.cone;
  }
  return null;
}

function talentCandidates(c: Character) {
  const pts = classPoints(c);
  const spentTotal = Object.values(pts).reduce((a, b) => a + b, 0);
  const remaining = TOTAL_BUILD_POINTS - spentTotal;
  const taken = new Set(c.talents);

  return TALENT_IDS
    .map((id) => TALENTS[id])
    .filter((t) => {
      if (taken.has(t.id)) return false;
      const row = BUILDS[t.id];
      if (!row || row.temperament === null) return false;
      const cost = coneCost(c.classId, t.cone);
      if (cost === null || cost > remaining) return false;
      if (t.ring > 1 && !ringOpen(c, t.cone, t.ring)) return false;
      if (row.needs.length > 0 && !row.needs.some((n) => taken.has(n))) return false;
      return true;
    });
}

function nextTalent(c: Character): string | null {
  const cands = talentCandidates(c);
  if (!cands.length) return null;

  const rng = seededRng(`build|${c.id}|talent|${c.talents.length}`);
  const temp = temperament(c);
  const pts = classPoints(c);
  const own = c.classId;
  const second = secondClassOf(c);
  const taken = new Set(c.talents);

  // 1. Class (in HEX order)
  const candClasses = HEX.filter((cl) => cands.some((t) => t.cone === cl));
  const otherCount = candClasses.filter((cl) => cl !== own && cl !== second).length;
  const classWeights = candClasses.map((cl) => {
    if (!second) {
      if (cl === own) return 40 * pts[own];
      const d = hexDistance(own, cl);
      return d === 1 ? 3 : 0.75;
    }
    const T = pts[own] + pts[second] + 2;
    if (cl === own) return (99 * pts[own]) / T;
    if (cl === second) return (99 * (pts[second] + 2)) / T;
    return 1 / otherCount;
  });
  const chosenClass = pickWeighted(candClasses, classWeights, rng);

  // 2. Ring (highest first: 65, 25, then 10 split among the rest)
  const classCands = cands.filter((t) => t.cone === chosenClass);
  const candRings = ([4, 3, 2, 1] as const).filter((r) => classCands.some((t) => t.ring === r));
  const restCount = Math.max(1, candRings.length - 2);
  const ringWeights = candRings.map((_, i) => (i === 0 ? 65 : i === 1 ? 25 : 10 / restCount));
  const chosenRing = pickWeighted(candRings, ringWeights, rng);

  // 3. Talent (in data/talents.ts order)
  const ringCands = classCands.filter((t) => t.ring === chosenRing);
  const start = CLASSES[own].attrs;
  const topTwo = [...STAT_IDS].sort((a, b) => start[b] - start[a]).slice(0, 2);
  const hasDamageAbility = c.talents.some((id) => !!TALENTS[id]?.ability?.type);

  const talentWeights = ringCands.map((t) => {
    const row = BUILDS[t.id];
    let w = 1;
    if (row.temperament === temp) w *= 2;
    const synCount = row.synergies.filter((syn) => taken.has(syn)).length;
    if (synCount === 1) w *= 1.5;
    else if (synCount >= 2) w *= 2.25;
    if (row.stats.some((s) => topTwo.includes(s))) w *= 1.5;
    if (t.ability?.type) {
      if (!hasDamageAbility) {
        w *= 3;
      } else if (
        c.talents.some(
          (id) =>
            TALENTS[id]?.ability?.type === t.ability!.type &&
            TALENTS[id]?.ability?.target === t.ability!.target,
        )
      ) {
        w *= 0.6;
      }
    }
    return w;
  });

  return pickWeighted(ringCands, talentWeights, rng).id;
}

function computePathLevels(c: Character): { id: string; level: number }[] {
  const sim: Character = { ...c, talents: [...c.talents] };
  while (true) {
    const nid = nextTalent(sim);
    if (!nid) break;
    sim.talents.push(nid);
  }

  const ownRootId = coneRoot(c.classId).id;
  const pathLevels: { id: string; level: number }[] = [];
  let spentPts = 0;
  for (const id of sim.talents) {
    const t = TALENTS[id];
    if (!t) continue;
    if (id === ownRootId) {
      pathLevels.push({ id, level: 1 });
    } else {
      spentPts += coneCost(c.classId, t.cone) ?? 0;
      pathLevels.push({ id, level: 3 * spentPts });
    }
  }
  return pathLevels;
}

function nextStat(c: Character, pathLevels: { id: string; level: number }[]): AttrId {
  const start = CLASSES[c.classId].attrs;
  const startSum = STAT_IDS.reduce((a, id) => a + start[id], 0);
  const attrSum = STAT_IDS.reduce((a, id) => a + c.attrs[id], 0);
  const k = attrSum - startSum;
  const rng = seededRng(`build|${c.id}|stat|${k}`);

  const lv = 2 + Math.floor(k / 2);
  const current: string[] = [];
  const next: string[] = [];
  for (const entry of pathLevels) {
    if (entry.level <= lv) current.push(entry.id);
    else if (next.length < 2) next.push(entry.id);
  }

  const ranked = [...STAT_IDS].sort((a, b) => start[b] - start[a]);
  const weights: Record<AttrId, number> = {
    audacity: 0.3,
    reflexes: 0.3,
    thickSkin: 0.3,
    bureaucratese: 0.3,
    streetSmarts: 0.3,
    smallTalk: 0.3,
  };
  weights[ranked[0]] = 4;
  weights[ranked[1]] = 3;
  weights[ranked[2]] = 1;

  for (const id of current) {
    for (const s of BUILDS[id]?.stats ?? []) weights[s] += 1;
  }
  for (const id of next) {
    for (const s of BUILDS[id]?.stats ?? []) weights[s] += 0.5;
  }

  let cafCost = 0;
  let patCost = 0;
  let digCost = 0;
  const addCost = (id: string, mult: number) => {
    const ab = TALENTS[id]?.ability;
    if (!ab) return;
    if (ab.cost.caffeine) cafCost += ab.cost.caffeine * mult;
    if (ab.cost.patience) patCost += ab.cost.patience * mult;
    if (ab.cost.dignity || ab.cost.dignityPct) digCost += 10 * mult;
  };
  for (const id of current) addCost(id, 1);
  for (const id of next) addCost(id, 0.5);
  const totalCost = cafCost + patCost + digCost;
  if (totalCost > 0) {
    weights.audacity += (2 * cafCost) / totalCost;
    weights.streetSmarts += (2 * patCost) / totalCost;
    weights.thickSkin += (2 * digCost) / totalCost;
  }

  if (c.attrs.reflexes >= 40) weights.reflexes *= 0.3;
  if (c.attrs.thickSkin >= 32) weights.thickSkin *= 0.3;
  if (c.attrs.bureaucratese >= 25) weights.bureaucratese *= 0.3;

  return pickWeighted(
    STAT_IDS,
    STAT_IDS.map((id) => weights[id]),
    rng,
  );
}

/** Companion temperament derived deterministically from id and class cone (DES-76, DES-77). */
export function temperament(c: Character): Temperament {
  const cone = coneTalents(c.classId);
  const counts = TEMPERAMENT_ORDER.map((t) => cone.filter((x) => BUILDS[x.id]?.temperament === t).length);
  const rng = seededRng(`build|${c.id}|temperament`);
  return pickWeighted(TEMPERAMENT_ORDER, counts, rng);
}

/** Spends available stat and talent points according to DES-76. Returns true if anything was spent. */
export function autoSpend(c: Character): boolean {
  if (c.unique) {
    const hadPts = c.statPoints > 0 || c.talentPoints > 0;
    const learned = applyUniqueProgress(c);
    return hadPts || learned.length > 0;
  }
  let spent = false;
  if (c.statPoints > 0) {
    const pathLevels = computePathLevels(c);
    while (c.statPoints > 0) {
      if (!spendPoint(c, nextStat(c, pathLevels))) break;
      spent = true;
    }
  }
  while (c.talentPoints > 0) {
    const tid = nextTalent(c);
    if (!tid) break;
    const cost = coneCost(c.classId, TALENTS[tid].cone);
    if (cost === null || c.talentPoints < cost) break;
    if (!learnTalent(c, tid)) break;
    spent = true;
  }
  return spent;
}

/** Creates a non-unique companion with its hidden build spent and full resources (DES-77). */
export function createCompanion(name: string, classId: ClassId, level = 1): Character {
  const c = createCharacter(name, classId, level);
  autoSpend(c);
  c.cur = { ...maxStats(c) };
  return c;
}

/** Random companion around the given level, born via createCompanion (DES-77). */
export function randomCompanion(aroundLevel: number, forceClass?: ClassId): Character {
  const classId = forceClass ?? pick(Object.keys(CLASSES) as ClassId[]);
  const level = Math.max(1, Math.min(MAX_LEVEL, aroundLevel + pick([-1, 0, 0, 1])));
  return createCompanion(`${pick(FIRST_NAMES)} ${pick(EPITHETS)}`, classId, level);
}
