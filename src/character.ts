import { CLASSES, MAX_LEVEL, RESOURCE_BASE, RESOURCE_PER_LEVEL, STAT_POINTS_PER_LEVEL, TALENT_EVERY } from './data/classes';
import { cost } from './data/economy';
import { GRADE, ITEMS, FIST_POWER, type GearEffect } from './data/items';
import { AFFIXES, KNOCKOFF } from './data/gear';
import { charAffix, effectMult } from './gear';
import { STAT, STAT_IDS, STAT_PIVOT } from './data/stats';
import { ABILITIES, coneCost, coneRoot, hexDistance, TALENTS, type TalentDef } from './data/talents';
import { EPITHETS, FIRST_NAMES } from './data/text';
import { UNIQUES } from './data/uniques';
import type { AttrId, Attributes, Character, ClassId, GameState, ResourceId, Stats } from './types';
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
/** Strength of a gear special effect on a character: 0 = none, 1 = full, 0.5 = a Knock-off (both slots add up). */
export function gearMult(c: Character, effect: GearEffect): number {
  let m = 0;
  for (const g of [c.weapon, c.accessory]) if (g && ITEMS[g.base]?.effect === effect) m += effectMult(g);
  return m;
}
export function gearHas(c: Character, effect: GearEffect): boolean {
  return gearMult(c, effect) > 0;
}

/** Accessory stat bonus of an equipped piece (Knock-off: +1 instead of +2). */
export function accessoryBonus(c: Character): Partial<Attributes> {
  const out: Partial<Attributes> = {};
  for (const g of [c.weapon, c.accessory]) {
    const bonus = g ? ITEMS[g.base]?.attrBonus : undefined;
    if (!bonus) continue;
    for (const [k, v] of Object.entries(bonus)) out[k as AttrId] = (out[k as AttrId] ?? 0) + (g!.rarity === 'knockoff' ? Math.max(1, Math.floor((v ?? 0) / 2)) : v ?? 0);
  }
  return out;
}

/** Stat bonuses from gear: accessory bonus plus stat suffixes (Bold, Quick, ...). */
export function gearAttrBonus(c: Character): Partial<Attributes> {
  const out = accessoryBonus(c);
  for (const a of Object.keys(AFFIXES) as (keyof typeof AFFIXES)[]) {
    const attr = AFFIXES[a].attr;
    if (attr) {
      const v = charAffix(c, a);
      if (v) out[attr] = (out[attr] ?? 0) + v;
    }
  }
  return out;
}

/** Stats including gear bonuses. */
export function effAttrs(c: Character): Attributes {
  const out = { ...c.attrs };
  for (const [k, v] of Object.entries(gearAttrBonus(c))) out[k as AttrId] += v ?? 0;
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
  dignityPct += 0.1 * gearMult(c, 'dignity10');
  dignityPct += charAffix(c, 'proud') / 100;
  out.dignity = Math.round(out.dignity * dignityPct);
  out.caffeine = Math.round(out.caffeine * (1 + charAffix(c, 'caffeinated') / 100));
  out.patience = Math.round(out.patience * (1 + charAffix(c, 'zen') / 100));
  for (const g of [c.weapon, c.accessory]) {
    const mod = g ? ITEMS[g.base]?.maxMod : undefined;
    if (!mod) continue;
    for (const r of RESOURCES) {
      const v = mod[r] ?? 0;
      out[r] = Math.max(1, out[r] + (v > 0 ? Math.round(v * effectMult(g!)) : v));
    }
  }
  return out;
}

export function clampToMax(c: Character): void {
  const m = maxStats(c);
  for (const r of RESOURCES) c.cur[r] = Math.max(0, Math.min(m[r], c.cur[r]));
}

export function weaponPower(c: Character): number {
  const it = c.weapon ? ITEMS[c.weapon.base] : undefined;
  if (!it?.power) return FIST_POWER;
  return c.weapon!.rarity === 'knockoff' ? Math.max(1, Math.round(it.power * KNOCKOFF.power)) : it.power;
}

/** Letter-grade scaling bonus of the equipped weapon. */
export function weaponBonus(c: Character): number {
  const sc = c.weapon ? ITEMS[c.weapon.base]?.scaling : undefined;
  if (!sc) return 0;
  const a = effAttrs(c);
  let sum = 0;
  for (const [k, g] of Object.entries(sc)) sum += GRADE[g!] * a[k as AttrId];
  if (c.weapon!.rarity === 'knockoff') sum *= KNOCKOFF.power;
  return Math.floor(sum);
}

/** Base damage before randomness/defense: weapon power + scaling + 2 x level. */
export function attackPower(c: Character): number {
  return weaponPower(c) + weaponBonus(c) + 2 * c.level;
}

/**
 * Attack shown in menus: base attack times the % damage from gear (special effects and suffixes)
 * for a plain attack (physical, or mental with a weapon that hits mentally). Talents and statuses not included.
 */
export function gearAttack(c: Character): number {
  const mental = gearHas(c, 'mentalHits');
  const typeMult = mental
    ? 1 + 0.1 * gearMult(c, 'mentalDmg') + charAffix(c, 'condescending') / 100
    : 1 + 0.1 * gearMult(c, 'physDmg') + charAffix(c, 'heavy') / 100;
  return Math.round(attackPower(c) * typeMult * (1 + charAffix(c, 'sharp') / 100));
}

export function defense(c: Character): number {
  return Math.floor(c.level / 2) + Math.round(2 * gearMult(c, 'guard'));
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
  if (level < 10) return 70 + 23 * n * n;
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

export function randomCompanion(aroundLevel: number, forceClass?: ClassId): Character {
  const classId = forceClass ?? pick(Object.keys(CLASSES) as ClassId[]);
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
    if (c.unique) {
      const learned = applyUniqueProgress(c);
      msgs.push(`${c.name} reached level ${c.level}!${learned.length ? ` New: ${learned.join(', ')}.` : ''}`);
    } else {
      msgs.push(`${c.name} reached level ${c.level}! +${STAT_POINTS_PER_LEVEL} stat points${talent ? ', +1 talent point' : ''}.`);
    }
  }
  if (msgs.length) {
    // A level-up is a full heal: every resource back to max.
    c.cur = { ...maxStats(c) };
    msgs.push(`${c.name} is fully restored.`);
  }
  if (c.level >= MAX_LEVEL) c.xp = 0;
  return msgs;
}

/** Companions waiting at the Base earn this share of the XP the player earns. */
export const BASE_XP_SHARE = 0.15;

/** Gives the companions at the Base their share of `playerXp`. Returns level-up messages. */
export function baseShareXp(s: GameState, playerXp: number): string[] {
  const xp = Math.round(playerXp * BASE_XP_SHARE);
  if (xp <= 0) return [];
  return s.reserve.flatMap((c) => gainXp(c, xp).map((m) => `🏠 ${m}`));
}

export function recruitCost(c: Character, buyer?: Character, discount = 0): number {
  return cost(50 * c.level * (buyer ? priceMult(buyer) : 1) * (1 - discount));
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

// ---------- unique companions (fixed progression) ----------

/** A unique companion at the given level: stats grown and abilities learned along their fixed path. */
export function createUnique(id: string, level: number): Character {
  const u = UNIQUES[id];
  const c = createCharacter(u.name, u.classId, 1);
  c.unique = id;
  c.attrs = { ...u.attrs };
  c.talents = [];
  c.level = Math.max(1, Math.min(MAX_LEVEL, level));
  c.statPoints = STAT_POINTS_PER_LEVEL * (c.level - 1);
  applyUniqueProgress(c);
  c.cur = { ...maxStats(c) };
  return c;
}

/**
 * Turns the points of a unique companion into its fixed growth and adds the abilities due by its level.
 * Returns the names of newly learned abilities.
 */
export function applyUniqueProgress(c: Character): string[] {
  const u = c.unique ? UNIQUES[c.unique] : undefined;
  if (!u) return [];
  const before = maxStats(c);
  const per = Object.values(u.growth).reduce((a, v) => a + (v ?? 0), 0) || 1;
  while (c.statPoints >= per) {
    for (const [k, v] of Object.entries(u.growth)) c.attrs[k as AttrId] += v ?? 0;
    c.statPoints -= per;
  }
  c.statPoints = 0;
  c.talentPoints = 0;
  const learned: string[] = [];
  for (const a of u.abilities) {
    if (a.level <= c.level && !c.talents.includes(a.id)) {
      c.talents.push(a.id);
      learned.push(ABILITIES[a.id]?.name ?? a.id);
    }
  }
  const after = maxStats(c);
  for (const r of RESOURCES) c.cur[r] = Math.max(0, c.cur[r] + after[r] - before[r]);
  return learned;
}

/** Bots and companions: points alternate between the class's two best stats, talents follow their own cone. */
export function autoSpend(c: Character): void {
  if (c.unique) {
    applyUniqueProgress(c);
    return;
  }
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
  if (t.ring > 1 && !ringOpen(c, t.cone, t.ring)) return { ok: false, cost, reason: `Needs a Ring ${t.ring - 1} talent` };
  if (c.talentPoints < cost) return { ok: false, cost, reason: `Needs ${cost} point${cost > 1 ? 's' : ''}` };
  return { ok: true, cost };
}

/** A ring opens once any one talent of the ring before it (same cone) is learned. */
export function ringOpen(c: Character, cone: ClassId, ring: number): boolean {
  return ring <= 1 || c.talents.some((id) => TALENTS[id]?.cone === cone && TALENTS[id].ring === ring - 1);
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
  return STAT.initBase + STAT.initPer * effAttrs(c).reflexes + 2 * c.level;
}
export function dodgeChance(c: Character): number {
  return clamp(STAT.dodgePer * above(c, 'reflexes') + 0.1 * gearMult(c, 'dodge') + charAffix(c, 'slippery') / 100, 0, 0.35);
}
export function damageTakenMult(c: Character): number {
  let m = clamp(1 - STAT.armorPct * above(c, 'thickSkin'), 0.6, 1.1);
  if (hasTalent(c, 'blockedReported')) m *= 0.85;
  if (hasTalent(c, 'insuranceFraud') && c.cur.dignity < maxStats(c).dignity * 0.25) m *= 0.8;
  m *= Math.max(0.5, 1 - charAffix(c, 'padded') / 100);
  return m;
}
export function costMult(c: Character): number {
  return clamp(1 - STAT.costPct * above(c, 'bureaucratese'), 1 - STAT.maxCostCut, 1.1);
}
export function critChance(c: Character): number {
  return clamp(0.03 + STAT.critPer * above(c, 'streetSmarts') + 0.1 * gearMult(c, 'crit') + charAffix(c, 'lucky') / 100, 0, 0.5);
}
export function resistChance(c: Character, party: Character[] = []): number {
  let r = STAT.resistPer * above(c, 'streetSmarts');
  if (anyHas([c, ...party], 'readsLeaflet')) r += 0.2;
  r += 0.25 * gearMult(c, 'resist') + charAffix(c, 'unbothered') / 100;
  return clamp(r, 0, 0.75);
}
/** Extra success for distractions and debuffs. */
export function socialBonus(c: Character): number {
  let b = STAT.socialPer * above(c, 'smallTalk');
  if (hasTalent(c, 'nameDropper')) b += 0.2;
  b += 0.15 * gearMult(c, 'debuff');
  return clamp(b, -0.2, STAT.maxSocial);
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
