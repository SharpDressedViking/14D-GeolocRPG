import { ABILITIES, ABILITY_UNLOCK_LEVELS, CLASSES, MAX_LEVEL, RESOURCE_BASE, RESOURCE_PER_LEVEL, STAT_POINTS_PER_LEVEL } from './data/classes';
import { STAT, STAT_IDS, STAT_PIVOT } from './data/stats';
import { ITEMS, FIST_POWER } from './data/items';
import { EPITHETS, FIRST_NAMES } from './data/text';
import type { AttrId, Character, ClassId, ResourceId, Stats } from './types';
import { pick, uid } from './util';

export const RESOURCES: ResourceId[] = ['dignity', 'caffeine', 'patience'];

export function maxStats(c: Character): Stats {
  const a = c.attrs;
  const lv = c.level - 1;
  const out: Stats = {
    dignity: RESOURCE_BASE.dignity + STAT.dignityPer * a.thickSkin + RESOURCE_PER_LEVEL.dignity * lv,
    caffeine: RESOURCE_BASE.caffeine + STAT.caffeinePer * a.audacity + RESOURCE_PER_LEVEL.caffeine * lv,
    patience: RESOURCE_BASE.patience + STAT.patiencePer * a.streetSmarts + RESOURCE_PER_LEVEL.patience * lv,
  };
  for (const slot of [c.weapon, c.accessory]) {
    const mod = slot ? ITEMS[slot]?.maxMod : undefined;
    if (mod) for (const r of RESOURCES) out[r] = Math.max(1, out[r] + (mod[r] ?? 0));
  }
  return out;
}

export function clampToMax(c: Character): void {
  const m = maxStats(c);
  for (const r of RESOURCES) c.cur[r] = Math.max(0, Math.min(m[r], c.cur[r]));
}

export function weaponPower(c: Character): number {
  return c.weapon ? ITEMS[c.weapon]?.power ?? FIST_POWER : FIST_POWER;
}

/** Base damage before randomness/defense: weapon power + 2 x level. */
export function attackPower(c: Character): number {
  return weaponPower(c) + 2 * c.level;
}

export function defense(c: Character): number {
  return Math.floor(c.level / 2);
}

export function unlockedAbilities(c: Character): string[] {
  const abil = CLASSES[c.classId].abilities;
  return abil.filter((_, i) => c.level >= ABILITY_UNLOCK_LEVELS[i]);
}

/** XP needed to go from `level` to `level + 1`. */
export function xpToNext(level: number): number {
  // Quick first levels (~4 fights), then quadratic growth: ~8 fights by Lv5, ~17 by Lv9.
  const n = level - 1;
  return Math.round((50 + 23 * n * n) / 10) * 10;
}

export function createCharacter(name: string, classId: ClassId, level = 1): Character {
  const c: Character = {
    id: uid('c'),
    name,
    classId,
    level,
    xp: 0,
    cur: { dignity: 0, caffeine: 0, patience: 0 },
    attrs: { ...CLASSES[classId].attrs },
    statPoints: STAT_POINTS_PER_LEVEL * (level - 1),
    weapon: null,
    accessory: null,
  };
  c.cur = { ...maxStats(c) };
  return c;
}

export function randomCompanion(aroundLevel: number): Character {
  const classId = pick(Object.keys(CLASSES) as ClassId[]);
  const level = Math.max(1, Math.min(MAX_LEVEL, aroundLevel + pick([-1, 0, 0, 1])));
  const c = createCharacter(`${pick(FIRST_NAMES)} ${pick(EPITHETS)}`, classId, level);
  autoSpend(c);
  return c;
}

/** Adds XP, handles level-ups. Returns messages describing level-ups / unlocks. */
export function gainXp(c: Character, amount: number): string[] {
  const msgs: string[] = [];
  if (c.level >= MAX_LEVEL) return msgs;
  c.xp += amount;
  while (c.level < MAX_LEVEL && c.xp >= xpToNext(c.level)) {
    c.xp -= xpToNext(c.level);
    const before = maxStats(c);
    c.level += 1;
    c.statPoints += STAT_POINTS_PER_LEVEL;
    const after = maxStats(c);
    for (const r of RESOURCES) c.cur[r] += after[r] - before[r];
    msgs.push(`${c.name} reached level ${c.level}! +${STAT_POINTS_PER_LEVEL} stat points.`);
    const idx = ABILITY_UNLOCK_LEVELS.indexOf(c.level);
    if (idx >= 0) {
      const abId = CLASSES[c.classId].abilities[idx];
      msgs.push(`${c.name} learned ${ABILITIES[abId].name}!`);
    }
  }
  if (c.level >= MAX_LEVEL) c.xp = 0;
  return msgs;
}

export function recruitCost(c: Character, buyer?: Character): number {
  return Math.round(50 * c.level * (buyer ? priceMult(buyer) : 1));
}

/** Spend one stat point. Max resources grow with it, and so does the current value. */
export function spendPoint(c: Character, id: AttrId): boolean {
  if (c.statPoints <= 0) return false;
  const before = maxStats(c);
  c.statPoints -= 1;
  c.attrs[id] += 1;
  const after = maxStats(c);
  for (const r of RESOURCES) c.cur[r] += after[r] - before[r];
  return true;
}

/** Companions spend their own points: alternately on the class's two best stats. */
export function autoSpend(c: Character): void {
  const start = CLASSES[c.classId].attrs;
  const best = [...STAT_IDS].sort((x, y) => start[y] - start[x]).slice(0, 2);
  let i = 0;
  while (c.statPoints > 0) spendPoint(c, best[i++ % 2]);
}

/** Older saves had no stats: give the class start and the points earned so far. */
export function ensureAttrs(c: Character): void {
  if (!c.attrs) {
    c.attrs = { ...CLASSES[c.classId].attrs };
    c.statPoints = STAT_POINTS_PER_LEVEL * (c.level - 1);
  }
  c.statPoints ??= 0;
}

// ---------- stat effects (numbers in data/stats.ts) ----------

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const above = (c: Character, id: AttrId) => c.attrs[id] - STAT_PIVOT;

/** Damage multiplier from the stat that drives an attack or ability. */
export function scaleMult(c: Character, id: AttrId): number {
  const per: Partial<Record<AttrId, number>> = {
    audacity: STAT.physPct,
    reflexes: STAT.physPct,
    thickSkin: STAT.mentalPct,
    bureaucratese: STAT.mentalPct,
    smallTalk: STAT.mentalPct,
    streetSmarts: STAT.healPct,
  };
  return Math.max(0.8, 1 + (per[id] ?? 0) * above(c, id));
}
export function initiative(c: Character): number {
  return 25 + STAT.initPer * c.attrs.reflexes + 2 * c.level;
}
export function dodgeChance(c: Character): number {
  return clamp(STAT.dodgePer * above(c, 'reflexes'), 0, 0.3);
}
export function damageTakenMult(c: Character): number {
  return clamp(1 - STAT.armorPct * above(c, 'thickSkin'), 0.6, 1.2);
}
export function costMult(c: Character): number {
  return clamp(1 - STAT.costPct * above(c, 'bureaucratese'), 0.6, 1.15);
}
export function critChance(c: Character): number {
  return clamp(0.03 + STAT.critPer * above(c, 'streetSmarts'), 0, 0.4);
}
export function resistChance(c: Character): number {
  return clamp(STAT.resistPer * above(c, 'streetSmarts'), 0, 0.5);
}
export function socialBonus(c: Character): number {
  return clamp(STAT.socialPer * above(c, 'smallTalk'), -0.2, 0.4);
}
export function fleeBonus(c: Character): number {
  return STAT.fleePer * above(c, 'reflexes');
}
/** Price multiplier for shops and companions, from the player's Small Talk. */
export function priceMult(c: Character): number {
  return 1 - clamp(STAT.discountPer * above(c, 'smallTalk'), -0.1, STAT.maxDiscount);
}
/** Multiplier on the coins lost when defeated, from the player's Thick Skin. */
export function defeatLossMult(c: Character): number {
  return clamp(1 - STAT.defeatLossPct * above(c, 'thickSkin'), 0.3, 1.3);
}
export function questCoinMult(c: Character): number {
  return Math.max(0.9, 1 + STAT.questPct * above(c, 'bureaucratese'));
}
