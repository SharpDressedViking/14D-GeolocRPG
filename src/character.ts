import { CLASSES, MAX_LEVEL, RESOURCE_BASE, RESOURCE_PER_LEVEL, STAT_POINTS_PER_LEVEL, TALENT_EVERY } from './data/classes';
import { GRADE, ITEMS, FIST_POWER, type GearEffect } from './data/items';
import { STAT, STAT_IDS, STAT_PIVOT } from './data/stats';
import { ABILITIES, coneCost, coneRoot, hexDistance, TALENTS, type TalentDef } from './data/talents';
import { EPITHETS, FIRST_NAMES } from './data/text';
import type { AttrId, Attributes, Character, ClassId, ResourceId, Stats } from './types';
import { pick, uid } from './util';

export const RESOURCES: ResourceId[] = ['dignity', 'caffeine', 'patience'];

// ---------- talents & gear lookups ----------

export function hasTalent(c: Character, id: string): boolean {
  return c.talents.includes(id);
}
/** True if any of the given characters has the talent (party-wide passives). */
export function anyHas(list: Character[], id: string): boolean {
  return list.some((c) => hasTalent(c, id));
}
export function gearHas(c: Character, effect: GearEffect): boolean {
  return (!!c.weapon && ITEMS[c.weapon]?.effect === effect) || (!!c.accessory && ITEMS[c.accessory]?.effect === effect);
}

/** Stats including accessory bonuses. */
export function effAttrs(c: Character): Attributes {
  const out = { ...c.attrs };
  const bonus = c.accessory ? ITEMS[c.accessory]?.attrBonus : undefined;
  if (bonus) for (const [k, v] of Object.entries(bonus)) out[k as AttrId] += v ?? 0;
  return out;
}

export function maxStats(c: Character): Stats {
  const a = effAttrs(c);
  const lv = c.level - 1;
  const out: Stats = {
    dignity: RESOURCE_BASE.dignity + STAT.dignityPer * a.thickSkin + RESOURCE_PER_LEVEL.dignity * lv,
    caffeine: RESOURCE_BASE.caffeine + STAT.caffeinePer * a.audacity + RESOURCE_PER_LEVEL.caffeine * lv,
    patience: RESOURCE_BASE.patience + STAT.patiencePer * a.streetSmarts + RESOURCE_PER_LEVEL.patience * lv,
  };
  let dignityPct = 1;
  if (hasTalent(c, 'suvEnergy')) dignityPct += 0.15;
  if (gearHas(c, 'dignity10')) dignityPct += 0.1;
  out.dignity = Math.round(out.dignity * dignityPct);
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

/** Letter-grade scaling bonus of the equipped weapon. */
export function weaponBonus(c: Character): number {
  const sc = c.weapon ? ITEMS[c.weapon]?.scaling : undefined;
  if (!sc) return 0;
  const a = effAttrs(c);
  let sum = 0;
  for (const [k, g] of Object.entries(sc)) sum += GRADE[g!] * a[k as AttrId];
  return Math.floor(sum);
}

/** Base damage before randomness/defense: weapon power + scaling + 2 x level. */
export function attackPower(c: Character): number {
  return weaponPower(c) + weaponBonus(c) + 2 * c.level;
}

export function defense(c: Character): number {
  return Math.floor(c.level / 2) + (gearHas(c, 'guard') ? 2 : 0);
}

/** Active talents, in cone order: the abilities usable in combat. */
export function unlockedAbilities(c: Character): string[] {
  return c.talents.filter((id) => ABILITIES[id]);
}

// ---------- levels & XP ----------

/** XP needed to go from `level` to `level + 1`. */
export function xpToNext(level: number): number {
  return Math.round((baseXpToNext(level) * XP_SLOWDOWN) / 10) * 10;
}

/** Global pace knob: 1.15 = every level needs 15% more XP (12/15: "rallentare un pelo"). */
const XP_SLOWDOWN = 1.15;

function baseXpToNext(level: number): number {
  const n = level - 1;
  // Up to Lv10: quick first levels (~4 fights), ~17 solo fights at Lv9 (before XP_SLOWDOWN).
  if (level < 10) return 50 + 23 * n * n;
  // After: about 17 fights at Lv10 growing to ~30 at Lv32 (a won fight gives roughly 8.85 x (level + 1) XP).
  const fights = 17 + 0.6 * (level - 9);
  return fights * 8.85 * (level + 1);
}

export function talentPointsAt(level: number): number {
  return Math.floor(level / TALENT_EVERY);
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
    talents: [coneRoot(classId).id],
    talentPoints: talentPointsAt(level),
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

/** Adds XP, handles level-ups. Returns messages describing level-ups. */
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
    const talent = c.level % TALENT_EVERY === 0;
    if (talent) c.talentPoints += 1;
    msgs.push(`${c.name} reached level ${c.level}! +${STAT_POINTS_PER_LEVEL} stat points${talent ? ', +1 talent point' : ''}.`);
  }
  if (c.level >= MAX_LEVEL) c.xp = 0;
  return msgs;
}

export function recruitCost(c: Character, buyer?: Character, discount = 0): number {
  return Math.round(50 * c.level * (buyer ? priceMult(buyer) : 1) * (1 - discount));
}

// ---------- stat points ----------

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

/** Bots and companions: points alternate between the class's two best stats, talents follow their own cone. */
export function autoSpend(c: Character): void {
  const start = CLASSES[c.classId].attrs;
  const best = [...STAT_IDS].sort((x, y) => start[y] - start[x]).slice(0, 2);
  let i = 0;
  while (c.statPoints > 0) spendPoint(c, best[i++ % 2]);
  autoTalents(c);
}

// ---------- talents ----------

export interface LearnCheck {
  ok: boolean;
  cost: number | null; // null = forbidden cone
  reason?: string;
}

export function talentCost(c: Character, t: TalentDef): number | null {
  return coneCost(c.classId, t.cone);
}

export function canLearn(c: Character, id: string): LearnCheck {
  const t = TALENTS[id];
  const cost = talentCost(c, t);
  if (hasTalent(c, id)) return { ok: false, cost, reason: 'Learned' };
  if (cost === null) return { ok: false, cost, reason: 'Opposite class: forbidden' };
  if (t.parent && !hasTalent(c, t.parent)) return { ok: false, cost, reason: `Needs ${TALENTS[t.parent].name}` };
  if (c.talentPoints < cost) return { ok: false, cost, reason: `Needs ${cost} point${cost > 1 ? 's' : ''}` };
  return { ok: true, cost };
}

export function learnTalent(c: Character, id: string): boolean {
  const chk = canLearn(c, id);
  if (!chk.ok) return false;
  const before = maxStats(c);
  c.talentPoints -= chk.cost!;
  c.talents.push(id);
  const after = maxStats(c);
  for (const r of RESOURCES) c.cur[r] += Math.max(0, after[r] - before[r]);
  return true;
}

/** Companions: learn what they can in their own cone, inner rings first, actives first. */
export function autoTalents(c: Character): void {
  const order = Object.values(TALENTS)
    .filter((t) => hexDistance(c.classId, t.cone) === 0)
    .sort((a, b) => a.ring - b.ring || (a.kind === b.kind ? 0 : a.kind === 'active' ? -1 : 1));
  let learned = true;
  while (learned && c.talentPoints > 0) {
    learned = false;
    for (const t of order) if (learnTalent(c, t.id)) { learned = true; break; }
  }
}

/** Older saves: stats from the class start, talents = own root, points for the levels already done. */
export function ensureProgress(c: Character): void {
  if (!c.attrs) {
    c.attrs = { ...CLASSES[c.classId].attrs };
    c.statPoints = STAT_POINTS_PER_LEVEL * (c.level - 1);
  }
  c.statPoints ??= 0;
  if (!c.talents) {
    c.talents = [coneRoot(c.classId).id];
    c.talentPoints = talentPointsAt(c.level);
  }
  c.talentPoints ??= 0;
}


// ---------- stat effects (numbers in data/stats.ts) ----------

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const above = (c: Character, id: AttrId) => effAttrs(c)[id] - STAT_PIVOT;

/** Damage/heal multiplier from the stat that drives an attack or ability. */
export function scaleMult(c: Character, id: AttrId): number {
  return Math.max(0.9, 1 + STAT.scalePct * above(c, id));
}
export function initiative(c: Character): number {
  return 25 + STAT.initPer * effAttrs(c).reflexes + 2 * c.level;
}
export function dodgeChance(c: Character): number {
  return clamp(STAT.dodgePer * above(c, 'reflexes') + (gearHas(c, 'dodge') ? 0.1 : 0), 0, 0.35);
}
export function damageTakenMult(c: Character): number {
  let m = clamp(1 - STAT.armorPct * above(c, 'thickSkin'), 0.6, 1.1);
  if (hasTalent(c, 'blockedReported')) m *= 0.85;
  if (hasTalent(c, 'insuranceFraud') && c.cur.dignity < maxStats(c).dignity * 0.25) m *= 0.8;
  return m;
}
export function costMult(c: Character): number {
  return clamp(1 - STAT.costPct * above(c, 'bureaucratese'), 0.6, 1.1);
}
export function critChance(c: Character): number {
  return clamp(0.03 + STAT.critPer * above(c, 'streetSmarts') + (gearHas(c, 'crit') ? 0.1 : 0), 0, 0.5);
}
export function resistChance(c: Character, party: Character[] = []): number {
  let r = STAT.resistPer * above(c, 'streetSmarts');
  if (anyHas([c, ...party], 'readsLeaflet')) r += 0.2;
  if (gearHas(c, 'resist')) r += 0.25;
  return clamp(r, 0, 0.75);
}
/** Extra success for distractions and debuffs. */
export function socialBonus(c: Character): number {
  let b = STAT.socialPer * above(c, 'smallTalk');
  if (hasTalent(c, 'nameDropper')) b += 0.2;
  if (gearHas(c, 'debuff')) b += 0.15;
  return clamp(b, -0.2, 0.5);
}
export function fleeBonus(c: Character): number {
  return STAT.fleePer * above(c, 'reflexes');
}
/** Price multiplier for shops and companions, from the player's Small Talk. */
export function priceMult(c: Character): number {
  return 1 - clamp(STAT.discountPer * above(c, 'smallTalk'), -0.1, STAT.maxDiscount);
}
/** Multiplier on the coins lost when defeated. */
export function defeatLossMult(c: Character): number {
  return clamp(1 - STAT.defeatLossPct * above(c, 'thickSkin'), 0.3, 1.3) * (hasTalent(c, 'anonymous') ? 0.5 : 1);
}
export function questCoinMult(c: Character): number {
  return Math.max(0.9, 1 + STAT.questPct * above(c, 'bureaucratese'));
}
