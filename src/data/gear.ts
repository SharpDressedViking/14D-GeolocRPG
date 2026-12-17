import type { AttrId } from '../types';

/**
 * Equipment rarity (design thread "Design equipment rarity system", 2026-12-17).
 * Rarity is a coloured tag, never part of the item name.
 * Knock-off = weaker base; Standard = base item; Brand Name / Limited / Numbered = same base + 1 / 2 / 3 random suffixes.
 * One of a Kind (handwritten unique items) is in the type list but not used yet.
 */
export type Rarity = 'knockoff' | 'standard' | 'brand' | 'limited' | 'numbered' | 'unique';

export interface RarityDef {
  name: string;
  color: string;
  affixes: number;
  /** Price multiplier on the base item price (buy; selling gives half). */
  price: number;
}

export const RARITIES: Record<Rarity, RarityDef> = {
  knockoff: { name: 'Knock-off', color: '#9e9e9e', affixes: 0, price: 0.5 },
  standard: { name: 'Standard', color: '#f2f2f2', affixes: 0, price: 1 },
  brand: { name: 'Brand Name', color: '#4caf50', affixes: 1, price: 2.5 },
  limited: { name: 'Limited Edition', color: '#42a5f5', affixes: 2, price: 4 },
  numbered: { name: 'Numbered Edition', color: '#b05cff', affixes: 3, price: 6 },
  unique: { name: 'One of a Kind', color: '#ef3b36', affixes: 0, price: 10 },
};
export const RARITY_ORDER: Rarity[] = ['knockoff', 'standard', 'brand', 'limited', 'numbered', 'unique'];

/** Knock-off base: weapon power and letter-grade bonus x0.75, accessory stat +1 instead of +2, special effects halved. */
export const KNOCKOFF = { power: 0.75, effect: 0.5 };

/** Armorer stock odds (user, 17/12). Brand Name only from player level 5. */
export const ARMORER_ODDS: { rarity: Rarity; p: number }[] = [
  { rarity: 'brand', p: 0.1 },
  { rarity: 'standard', p: 0.55 },
  { rarity: 'knockoff', p: 0.35 },
];
export const ARMORER_BRAND_MIN_LEVEL = 5;

/** Drop rarity odds (user, 17/12 22:28), rarest first; the last entry gets the rest. */
export const DROP_ODDS: Record<'overworld' | 'boss', { rarity: Rarity; p: number }[]> = {
  overworld: [
    { rarity: 'numbered', p: 0 },
    { rarity: 'limited', p: 0.005 },
    { rarity: 'brand', p: 0.05 },
    { rarity: 'standard', p: 0.6 },
    { rarity: 'knockoff', p: 0.345 },
  ],
  boss: [
    { rarity: 'numbered', p: 0.005 },
    { rarity: 'limited', p: 0.05 },
    { rarity: 'brand', p: 0.25 },
    { rarity: 'standard', p: 0.695 },
  ],
};
/** Chance that a won fight drops a piece of gear: normal fights / fights with a boss. */
export const GEAR_DROP_CHANCE = { overworld: 0.03, boss: 0.25 };

/** Max pieces of equipment in the bag (equipped items don't count). Drops beyond it are sold on the spot. */
export const GEAR_BAG_MAX = 30;

export type AffixId =
  | 'sharp' | 'heavy' | 'condescending' | 'lucky' | 'pushy' | 'padded' | 'slippery'
  | 'bold' | 'quick' | 'stubborn' | 'officious' | 'streetwise' | 'chatty'
  | 'proud' | 'caffeinated' | 'zen' | 'unbothered' | 'prickly' | 'smug' | 'haggler' | 'overachiever';

export interface AffixDef {
  name: string;
  /** Value when the item drops at level 1 and at level 33; linear in between, rounded. Fixed once dropped. */
  min: number;
  max: number;
  /** Text for a total value, e.g. "+12% damage". */
  text: (v: number) => string;
  /** Relative chance in the random roll. */
  weight: number;
  /** Stat affixes: which stat they raise. */
  attr?: AttrId;
}

const pct = (what: string) => (v: number) => `+${v}% ${what}`;
const stat = (attr: AttrId, label: string): Pick<AffixDef, 'min' | 'max' | 'text' | 'weight' | 'attr'> =>
  ({ min: 1, max: 4, text: (v) => `${label} +${v}`, weight: 0.5, attr });

/** Suffix pool (draft approved "for now" 17/12). The same suffix can roll more than once: values add up. */
export const AFFIXES: Record<AffixId, AffixDef> = {
  sharp: { name: 'Sharp', min: 3, max: 10, text: pct('damage'), weight: 1 },
  heavy: { name: 'Heavy', min: 5, max: 15, text: pct('physical damage'), weight: 1 },
  condescending: { name: 'Condescending', min: 5, max: 15, text: pct('mental damage'), weight: 1 },
  lucky: { name: 'Lucky', min: 2, max: 6, text: pct('critical chance'), weight: 1 },
  pushy: { name: 'Pushy', min: 3, max: 8, text: pct('chance to inflict a status on hit'), weight: 1 },
  padded: { name: 'Padded', min: 2, max: 7, text: (v) => `-${v}% damage taken`, weight: 1 },
  slippery: { name: 'Slippery', min: 2, max: 6, text: pct('dodge'), weight: 1 },
  bold: { name: 'Bold', ...stat('audacity', 'Audacity') },
  quick: { name: 'Quick', ...stat('reflexes', 'Reflexes') },
  stubborn: { name: 'Stubborn', ...stat('thickSkin', 'Thick Skin') },
  officious: { name: 'Officious', ...stat('bureaucratese', 'Bureaucratese') },
  streetwise: { name: 'Streetwise', ...stat('streetSmarts', 'Street Smarts') },
  chatty: { name: 'Chatty', ...stat('smallTalk', 'Small Talk') },
  proud: { name: 'Proud', min: 5, max: 12, text: pct('max Dignity'), weight: 1 },
  caffeinated: { name: 'Caffeinated', min: 5, max: 12, text: pct('max Caffeine'), weight: 1 },
  zen: { name: 'Zen', min: 5, max: 12, text: pct('max Patience'), weight: 1 },
  unbothered: { name: 'Unbothered', min: 5, max: 15, text: pct('status resistance'), weight: 1 },
  prickly: { name: 'Prickly', min: 1, max: 6, text: (v) => `attackers take ${v} damage`, weight: 1 },
  smug: { name: 'Smug', min: 2, max: 5, text: (v) => `+${v}% Dignity back when you knock out an enemy`, weight: 1 },
  haggler: { name: 'Haggler', min: 3, max: 10, text: pct('coins from fights'), weight: 1 },
  overachiever: { name: 'Overachiever', min: 3, max: 8, text: pct('XP from fights'), weight: 1 },
};
export const AFFIX_IDS = Object.keys(AFFIXES) as AffixId[];
