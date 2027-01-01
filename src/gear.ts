import { AFFIXES, AFFIX_IDS, ARMORER_BRAND_MIN_LEVEL, ARMORER_ODDS, DROP_ODDS, GEAR_BAG_MAX, KNOCKOFF, RARITIES, type AffixId, type Rarity } from './data/gear';
import { income } from './data/economy';
import { MAX_LEVEL } from './data/classes';
import { GEAR_IDS, ITEMS, type ItemDef } from './data/items';
import type { Character, GameState, Gear } from './types';
import { pick, rand, uid } from './util';

// ---------- rolling ----------

/**
 * "Rarest first" roll: entries are checked from the rarest; each check uses a fresh roll against
 * p / (what is left), so the final odds are exactly the p values. The last entry gets whatever is left.
 * Entries with p 0 are skipped (the others are scaled up to fill in).
 */
export function rollCascade<T>(table: { value: T; p: number }[], rng: () => number = rand): T {
  const live = table.filter((e) => e.p > 0);
  const total = live.reduce((a, e) => a + e.p, 0);
  let left = 1;
  for (let i = 0; i < live.length - 1; i++) {
    const p = live[i].p / total;
    if (rng() < p / left) return live[i].value;
    left -= p;
  }
  return live[live.length - 1].value;
}

/** Deterministic random source from a string (same seed = same rolls, e.g. a shop's stock for a day). */
export function seededRng(seed: string): () => number {
  let a = 2166136261;
  for (let i = 0; i < seed.length; i++) a = Math.imul(a ^ seed.charCodeAt(i), 16777619);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rollAffixes(n: number, rng: () => number = rand): AffixId[] {
  const total = AFFIX_IDS.reduce((a, id) => a + AFFIXES[id].weight, 0);
  const out: AffixId[] = [];
  for (let i = 0; i < n; i++) {
    let r = rng() * total;
    let pick = AFFIX_IDS[AFFIX_IDS.length - 1];
    for (const id of AFFIX_IDS) {
      r -= AFFIXES[id].weight;
      if (r < 0) { pick = id; break; }
    }
    out.push(pick);
  }
  return out;
}

export function makeGear(base: string, rarity: Rarity = 'standard', ilvl = 1, affixes?: AffixId[], rng: () => number = rand): Gear {
  return {
    uid: uid('g'),
    base,
    rarity,
    ilvl: Math.max(1, Math.min(MAX_LEVEL, Math.round(ilvl))),
    affixes: affixes ?? rollAffixes(RARITIES[rarity].affixes, rng),
  };
}

/** A piece an Armorer has in stock: rarity and suffixes are fixed by the seed (place + day + item). */
export function armorerGear(seed: string, base: string, level: number): Gear {
  const rng = seededRng(`${seed}|${base}`);
  const odds = ARMORER_ODDS.map((o) => ({ value: o.rarity, p: o.rarity === 'brand' && level < ARMORER_BRAND_MIN_LEVEL ? 0 : o.p }));
  const rarity = rollCascade(odds, rng);
  const g = makeGear(base, rarity, level, undefined, rng);
  g.uid = `shop:${seed}|${base}`;
  return g;
}

// ---------- lookups ----------

export function gearDef(g: Gear): ItemDef {
  return ITEMS[g.base];
}

export function isGearItem(id: string): boolean {
  const k = ITEMS[id]?.kind;
  return k === 'weapon' || k === 'accessory';
}

/** Value of one suffix on an item dropped at `ilvl`. */
export function affixValue(id: AffixId, ilvl: number): number {
  const a = AFFIXES[id];
  const t = (Math.max(1, Math.min(MAX_LEVEL, ilvl)) - 1) / (MAX_LEVEL - 1);
  return Math.round(a.min + (a.max - a.min) * t);
}

/** Suffixes of an item grouped: Sharp x2 = one row with count 2 and the summed value. */
export function affixRows(g: Gear): { id: AffixId; count: number; value: number }[] {
  const rows = new Map<AffixId, { id: AffixId; count: number; value: number }>();
  for (const id of g.affixes) {
    const r = rows.get(id) ?? { id, count: 0, value: 0 };
    r.count++;
    r.value += affixValue(id, g.ilvl);
    rows.set(id, r);
  }
  return [...rows.values()];
}

export function affixText(r: { id: AffixId; count: number; value: number }): string {
  const a = AFFIXES[r.id];
  return `${a.name}${r.count > 1 ? ` ×${r.count}` : ''}: ${a.text(r.value)}`;
}

/** Total of a suffix over a character's equipped items. */
export function charAffix(c: Character, id: AffixId): number {
  let v = 0;
  for (const g of [c.weapon, c.accessory]) if (g) for (const a of g.affixes) if (a === id) v += affixValue(a, g.ilvl);
  return v;
}

/** Strength of an item's special effect: Knock-offs do half. */
export function effectMult(g: Gear): number {
  return g.rarity === 'knockoff' ? KNOCKOFF.effect : 1;
}

/** Plain-text label, rarity in brackets unless Standard (for logs, toasts and loot lines). */
export function gearLabel(g: Gear): string {
  const it = gearDef(g);
  return `${it.icon} ${it.name}${g.rarity === 'standard' ? '' : ` (${RARITIES[g.rarity].name})`}`;
}

export function gearPrice(g: Gear): number {
  return Math.max(1, Math.round(gearDef(g).price * RARITIES[g.rarity].price));
}
/** Half the list price, after the income multiplier. */
export function gearSellPrice(g: Gear): number {
  return income(gearPrice(g) / 2);
}

// ---------- bag ----------

export function bagFull(s: GameState): boolean {
  return s.gear.length >= GEAR_BAG_MAX;
}

/** Puts a piece in the bag; if the bag is full it is sold on the spot. Returns the text to show. */
export function grantGear(s: GameState, g: Gear): string {
  if (bagFull(s)) {
    const n = gearSellPrice(g);
    s.coins += n;
    return `${gearLabel(g)} (bag full: sold for ${n} coins)`;
  }
  s.gear.push(g);
  return gearLabel(g);
}

/** Gives any item: consumables stack, equipment becomes a Standard piece at the player's level. Returns the text to show. */
export function grantItem(s: GameState, id: string): string {
  if (isGearItem(id)) return grantGear(s, makeGear(id, 'standard', s.player.level));
  s.inventory[id] = (s.inventory[id] ?? 0) + 1;
  return `${ITEMS[id].icon} ${ITEMS[id].name}`;
}

/** Every base item that can drop as equipment. */
export const DROP_POOL = ['umbrella', 'highlighter', 'keyring', ...GEAR_IDS];

/** A dropped piece: rarity from the drop table, at the player's level. Returns the text to show. */
export function dropGear(s: GameState, table: keyof typeof DROP_ODDS, pool: string[] = DROP_POOL): string {
  const rarity = rollCascade(DROP_ODDS[table].map((o) => ({ value: o.rarity, p: o.p })));
  return grantGear(s, makeGear(pick(pool), rarity, s.player.level));
}

/** Old saves stored equipment as item ids: turn them into Standard pieces. */
export function migrateGear(data: any): void {
  const lvl = data.player?.level ?? 1;
  const fix = (c: any) => {
    if (!c) return;
    for (const slot of ['weapon', 'accessory']) if (typeof c[slot] === 'string') c[slot] = ITEMS[c[slot]] ? makeGear(c[slot], 'standard', c.level ?? lvl, []) : null;
  };
  fix(data.player);
  for (const c of data.companions ?? []) fix(c);
  for (const o of Object.values(data.tavernOffers ?? {}) as any[]) for (const c of o.companions ?? []) fix(c);
  if (!Array.isArray(data.gear)) data.gear = [];
  for (const [id, n] of Object.entries(data.inventory ?? {}) as [string, number][]) {
    if (!isGearItem(id)) continue;
    for (let i = 0; i < n; i++) data.gear.push(makeGear(id, 'standard', lvl, []));
    delete data.inventory[id];
  }
}

/** Sell all Knock-off pieces from the bag. Returns how many were sold and coins gained. */
export function sellAllKnockoffs(s: GameState): { count: number; value: number } {
  const greys = s.gear.filter((g) => g.rarity === 'knockoff');
  const value = greys.reduce((a, g) => a + gearSellPrice(g), 0);
  if (!greys.length) return { count: 0, value: 0 };
  s.gear = s.gear.filter((g) => g.rarity !== 'knockoff');
  s.coins += value;
  return { count: greys.length, value };
}

/** Sell a single piece of gear from the bag. */
export function sellGear(s: GameState, g: Gear): number | null {
  if (!s.gear.includes(g)) return null;
  const price = gearSellPrice(g);
  s.gear = s.gear.filter((x) => x !== g);
  s.coins += price;
  return price;
}

/** Equip a piece of gear from the bag onto a character slot. */
export function equipGear(s: GameState, c: Character, slot: 'weapon' | 'accessory', g: Gear): boolean {
  if (!s.gear.includes(g)) return false;
  s.gear = s.gear.filter((x) => x !== g);
  if (c[slot]) s.gear.push(c[slot]!);
  c[slot] = g;
  return true;
}

/** Unequip a character's weapon or accessory into the bag. */
export function unequipGear(s: GameState, c: Character, slot: 'weapon' | 'accessory'): boolean {
  const cur = c[slot];
  if (!cur || bagFull(s)) return false;
  s.gear.push(cur);
  c[slot] = null;
  return true;
}
