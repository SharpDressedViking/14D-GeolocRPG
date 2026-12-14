import { ABILITIES, ABILITY_UNLOCK_LEVELS, CLASSES, LEVEL_GROWTH, MAX_LEVEL } from './data/classes';
import { ITEMS, FIST_POWER } from './data/items';
import { EPITHETS, FIRST_NAMES } from './data/text';
import type { Character, ClassId, ResourceId, Stats } from './types';
import { pick, uid } from './util';

export const RESOURCES: ResourceId[] = ['dignity', 'caffeine', 'patience'];

export function maxStats(c: Character): Stats {
  const base = CLASSES[c.classId].base;
  const mult = Math.pow(1 + LEVEL_GROWTH, c.level - 1);
  const out: Stats = {
    dignity: Math.round(base.dignity * mult),
    caffeine: Math.round(base.caffeine * mult),
    patience: Math.round(base.patience * mult),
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
  // ~8 solo fights at Lv1, growing with level (was 40 + 35/level: 3-5 fights per level).
  const n = level - 1;
  return Math.round((100 * (1 + 0.5 * n) * (1 + 0.2 * n)) / 10) * 10;
}

export function createCharacter(name: string, classId: ClassId, level = 1): Character {
  const c: Character = {
    id: uid('c'),
    name,
    classId,
    level,
    xp: 0,
    cur: { dignity: 0, caffeine: 0, patience: 0 },
    weapon: null,
    accessory: null,
  };
  c.cur = { ...maxStats(c) };
  return c;
}

export function randomCompanion(aroundLevel: number): Character {
  const classId = pick(Object.keys(CLASSES) as ClassId[]);
  const level = Math.max(1, Math.min(MAX_LEVEL, aroundLevel + pick([-1, 0, 0, 1])));
  return createCharacter(`${pick(FIRST_NAMES)} ${pick(EPITHETS)}`, classId, level);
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
    const after = maxStats(c);
    for (const r of RESOURCES) c.cur[r] += after[r] - before[r];
    msgs.push(`${c.name} reached level ${c.level}!`);
    const idx = ABILITY_UNLOCK_LEVELS.indexOf(c.level);
    if (idx >= 0) {
      const abId = CLASSES[c.classId].abilities[idx];
      msgs.push(`${c.name} learned ${ABILITIES[abId].name}!`);
    }
  }
  if (c.level >= MAX_LEVEL) c.xp = 0;
  return msgs;
}

export function recruitCost(c: Character): number {
  return 50 * c.level;
}
