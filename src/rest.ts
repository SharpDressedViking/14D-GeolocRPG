import { maxStats, RESOURCES } from './character';
import { restProfile } from './data/places';
import { addLog, party, partyDiscount } from './state';
import type { GameState, ResourceId } from './types';

/** Paid rest at taverns. Stronger rest costs more; cost scales with level (a won fight pays ~20 x level). */
export interface RestTier {
  id: string;
  name: string;
  amount: number; // fraction of max restored for the tavern's signature resource (others by the tavern profile)
  costPerLevel: number;
}

export const REST_TIERS: RestTier[] = [
  { id: 'quick', name: 'Quick Espresso', amount: 0.25, costPerLevel: 5 },
  { id: 'lunch', name: 'Proper Lunch', amount: 0.5, costPerLevel: 12 },
  { id: 'full', name: 'Full Rest', amount: 1, costPerLevel: 25 },
];
/** Free fallback when you can't afford anything, so you are never stuck. */
export const TAP_WATER = { id: 'water', name: 'Tap Water', dignity: 0.1 };

export function restCost(s: GameState, t: RestTier): number {
  return Math.round(t.costPerLevel * s.player.level * (1 - partyDiscount(s, 'tavern')));
}

/** Fraction of max restored per resource for a tier at a tavern of this kind. */
export function restAmounts(kind: string | undefined, t: RestTier): Record<ResourceId, number> {
  const prof = restProfile(kind);
  const out = {} as Record<ResourceId, number>;
  for (const r of RESOURCES) out[r] = t.amount >= 1 ? 1 : Math.min(1, t.amount * prof.restore[r]);
  return out;
}

export function canDrinkTapWater(s: GameState): boolean {
  return s.coins < restCost(s, REST_TIERS[0]);
}

/** Rest the whole party. Ends Humiliation on the spot. Returns false if it can't be afforded. */
export function rest(s: GameState, kind: string | undefined, tierId: string): boolean {
  let amounts: Record<ResourceId, number>;
  let name: string;
  if (tierId === TAP_WATER.id) {
    if (!canDrinkTapWater(s)) return false;
    amounts = { dignity: TAP_WATER.dignity, caffeine: 0, patience: 0 };
    name = TAP_WATER.name;
  } else {
    const t = REST_TIERS.find((x) => x.id === tierId);
    if (!t) return false;
    const cost = restCost(s, t);
    if (s.coins < cost) return false;
    s.coins -= cost;
    amounts = restAmounts(kind, t);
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
