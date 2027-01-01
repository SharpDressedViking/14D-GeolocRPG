import { maxStats, RESOURCES } from './character';
import { cost } from './data/economy';
import { restProfile, REST_MENU_ODDS, type RestTier } from './data/places';
import { rollCascade, seededRng } from './gear';
export type { RestTier };
import { addLog, party, partyDiscount } from './state';
import type { GameState, ResourceId } from './types';
import { distance } from './util';

/**
 * Paid rest at taverns: the menu depends on the kind of place (data/places.ts REST_PROFILES).
 * With a place id, not every place serves every option: the menu size (1-3 options) and which ones
 * are fixed per place (seeded by its id), so a given café always has the same menu.
 */
export function restTiers(kind: string | undefined, poiId?: string): RestTier[] {
  const all = restProfile(kind).tiers;
  if (!poiId) return [...all];
  const rng = seededRng(`menu|${poiId}`);
  const n = rollCascade(REST_MENU_ODDS.map((o) => ({ value: o.size, p: o.p })), rng);
  const keep = [...all];
  while (keep.length > n) keep.splice(Math.floor(rng() * keep.length), 1);
  return keep;
}
/** Free fallback when you can't afford anything, so you are never stuck. */
export const TAP_WATER = { id: 'water', name: 'Tap Water', dignity: 0.1 };

export function restCost(s: GameState, t: RestTier): number {
  return cost(t.costPerLevel * s.player.level * (1 - partyDiscount(s, 'tavern')));
}

/** Fraction of max restored per resource for a tier. */
export function restAmounts(t: RestTier): Record<ResourceId, number> {
  const out = {} as Record<ResourceId, number>;
  for (const r of RESOURCES) out[r] = Math.min(1, t.restore[r]);
  return out;
}

/** Tap Water is offered when you can't afford the cheapest thing on this place's menu. */
export function canDrinkTapWater(s: GameState, kind?: string, poiId?: string): boolean {
  return s.coins < Math.min(...restTiers(kind, poiId).map((t) => restCost(s, t)));
}

export interface RestRange {
  pos: { lat: number; lon: number } | null;
  at: { lat: number; lon: number };
  radius: number;
}

/** Rest the whole party. Ends Humiliation on the spot. Returns false if out of range or unaffordable. */
export function rest(s: GameState, kind: string | undefined, tierId: string, poiId?: string, range?: RestRange): boolean {
  if (range && (!range.pos || distance(range.pos, range.at) > range.radius)) return false;
  let amounts: Record<ResourceId, number>;
  let name: string;
  if (tierId === TAP_WATER.id) {
    if (!canDrinkTapWater(s, kind, poiId)) return false;
    amounts = { dignity: TAP_WATER.dignity, caffeine: 0, patience: 0 };
    name = TAP_WATER.name;
  } else {
    const t = restTiers(kind, poiId).find((x) => x.id === tierId);
    if (!t) return false;
    const cost = restCost(s, t);
    if (s.coins < cost) return false;
    s.coins -= cost;
    amounts = restAmounts(t);
    name = t.name;
  }
  for (const c of party(s)) {
    const m = maxStats(c);
    for (const r of RESOURCES) c.cur[r] = Math.min(m[r], c.cur[r] + Math.round(m[r] * amounts[r]));
    c.cur.dignity = Math.max(1, c.cur.dignity);
  }
  if (s.humiliatedUntil !== null) {
    s.humiliatedUntil = null;
    addLog(s, `${name}: you feel human again. Humiliation over.`);
  } else addLog(s, `${name}.`);
  return true;
}
