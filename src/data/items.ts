import { tr } from '../i18n';
import type { AttrId, PlaceType, ResourceId, Stats } from '../types';
import { cost } from './economy';
import { SHOP_PROFILES } from './subtypes';

export type ItemKind = 'consumable' | 'weapon' | 'accessory';

export interface ItemDef {
  id: string;
  name: string;
  icon: string;
  kind: ItemKind;
  price: number;
  soldAt: PlaceType[];
  desc: string;
  restore?: Partial<Record<ResourceId, number>>;
  cureAll?: boolean;
  power?: number; // weapon
  maxMod?: Partial<Stats>; // equipment modifiers to max resources
  /** Weapons: letter grade per stat; bonus = sum of GRADE[g] x stat, rounded down. */
  scaling?: Partial<Record<AttrId, Grade>>;
  /** Accessories: flat stat bonus. */
  attrBonus?: Partial<Record<AttrId, number>>;
  /** Special effect id, handled in combat (see EFFECT_INFO). */
  effect?: GearEffect;
}

export type Grade = 'S' | 'A' | 'B' | 'C' | 'D' | 'E';
export const GRADE: Record<Grade, number> = { S: 0.4, A: 0.3, B: 0.2, C: 0.15, D: 0.1, E: 0.05 };

export type GearEffect =
  | 'firstCrit' // +15% crit when acting first in the round
  | 'guard' // +2 defence
  | 'mentalHits' // basic attacks are mental damage
  | 'statusHits' // 15% chance to inflict a status on hit
  | 'selfieHits' // 25% chance the party gets Selfie Glow on hit
  | 'physGuard' // -10% damage from basic enemy attacks
  | 'physDmg' // +10% physical damage
  | 'dodge' // +10% dodge
  | 'firstCrit15' // +15% crit when acting first (accessory)
  | 'dignity10' // +10% max Dignity
  | 'thorns' // attackers take a little damage
  | 'calm' // -15% Patience drained by enemies
  | 'mentalDmg' // +10% mental damage
  | 'resist' // +25% status resistance
  | 'crit' // +10% crit
  | 'lowProfile' // enemies target you half as often
  | 'debuff'; // +15% success for distractions and debuffs

const weapon = (id: string, name: string, icon: string, price: number, power: number, scaling: ItemDef['scaling'], desc: string, effect?: GearEffect): ItemDef =>
  ({ id, name, icon, kind: 'weapon', price, soldAt: ['armorer'], power, scaling, desc, effect });
const accessory = (id: string, name: string, icon: string, attr: AttrId, desc: string, effect: GearEffect): ItemDef =>
  ({ id, name, icon, kind: 'accessory', price: 90, soldAt: ['armorer'], attrBonus: { [attr]: 2 }, desc, effect });

/** Weapons and accessories from the progression doc. */
const GEAR: ItemDef[] = [
  weapon('newspaper', 'Rolled-Up Newspaper', '🗞️', 100, 4, { audacity: 'A' }, 'A direct hit.'),
  weapon('trolley', 'Shopping Trolley', '🛒', 100, 4, { reflexes: 'A' }, '+15% critical chance when you act first.', 'firstCrit'),
  weapon('bikeChain', 'Bike Lock Chain', '⛓️', 100, 4, { thickSkin: 'A' }, 'Heavy: +2 defence.', 'guard'),
  weapon('orgChart', 'Laminated Org Chart', '🗂️', 100, 4, { bureaucratese: 'A' }, 'Attacks deal mental damage.', 'mentalHits'),
  weapon('receipt', 'Pharmacy Receipt (1 m long)', '🧾', 100, 4, { streetSmarts: 'A' }, '15% chance to inflict a status.', 'statusHits'),
  weapon('selfieStick', 'Selfie Stick', '🤳', 100, 4, { smallTalk: 'A' }, '25% chance to give the party Selfie Glow.', 'selfieHits'),
  weapon('antenna', 'Car Antenna', '📡', 140, 4, { audacity: 'B', reflexes: 'B' }, 'Whippy and fast.'),
  weapon('ergoKeyboard', 'Ergonomic Keyboard', '⌨️', 140, 4, { thickSkin: 'B', bureaucratese: 'B' }, 'Split layout, split skulls.'),
  weapon('corkscrew', 'Wine Bottle Opener', '🍷', 140, 4, { smallTalk: 'B', streetSmarts: 'B' }, 'For aperitivo emergencies.'),
  weapon('stapler', 'Stapler of Authority', '📎', 140, 4, { audacity: 'B', bureaucratese: 'B' }, 'Approved by management.'),
  weapon('handlebar', 'Scooter Handlebar', '🛴', 140, 4, { reflexes: 'B', smallTalk: 'B' }, 'Still has the bell.'),
  weapon('entitlement', 'Umbrella of Entitlement', '🌂', 160, 3, { audacity: 'C', thickSkin: 'C', reflexes: 'C' }, 'An all-rounder.'),
  accessory('gymHoodie', 'Gym Hoodie', '👕', 'audacity', '-10% damage from enemy attacks.', 'physGuard'),
  accessory('brassRings', 'Brass Knuckle Rings', '💍', 'audacity', '+10% physical damage.', 'physDmg'),
  accessory('runningShoes', 'Running Shoes', '👟', 'reflexes', '+10% dodge.', 'dodge'),
  accessory('fitnessTracker', 'Fitness Tracker', '⌚', 'reflexes', '+15% critical chance when you act first.', 'firstCrit15'),
  accessory('pufferJacket', 'Puffer Jacket', '🧥', 'thickSkin', '+10% max Dignity.', 'dignity10'),
  accessory('spikedCase', 'Spiked Phone Case', '📱', 'thickSkin', 'Enemies that hit you take a little damage.', 'thorns'),
  accessory('lanyard', 'Lanyard Badge', '🪪', 'bureaucratese', '-15% Patience drained by enemies.', 'calm'),
  accessory('redPen', 'Red Pen', '🖊️', 'bureaucratese', '+10% mental damage.', 'mentalDmg'),
  accessory('headphones', 'Noise-Cancelling Headphones', '🎧', 'streetSmarts', '+25% status resistance.', 'resist'),
  accessory('lottery', 'Lucky Lottery Ticket', '🎟️', 'streetSmarts', '+10% critical chance.', 'crit'),
  accessory('airpod', 'Airpod (Just One)', '🎧', 'smallTalk', 'Enemies target you half as often.', 'lowProfile'),
  accessory('businessCards', 'Business Cards', '📇', 'smallTalk', '+15% success for distractions and debuffs.', 'debuff'),
];

export const ITEMS: Record<string, ItemDef> = {
  espresso: {
    id: 'espresso',
    name: 'Double Espresso',
    icon: '☕',
    kind: 'consumable',
    price: 15,
    soldAt: ['tavern', 'emporium'],
    desc: '+30 Caffeine',
    restore: { caffeine: 30 },
  },
  croissant: {
    id: 'croissant',
    name: 'Emergency Croissant',
    icon: '🥐',
    kind: 'consumable',
    price: 15,
    soldAt: ['emporium'],
    desc: '+25 Dignity',
    restore: { dignity: 25 },
  },
  chamomile: {
    id: 'chamomile',
    name: 'Chamomile Tea',
    icon: '🍵',
    kind: 'consumable',
    price: 15,
    soldAt: ['emporium'],
    desc: '+30 Patience',
    restore: { patience: 30 },
  },
  ibuprofen: {
    id: 'ibuprofen',
    name: 'Ibuprofen 400',
    icon: '💊',
    kind: 'consumable',
    price: 30,
    soldAt: ['alchemist'],
    desc: '+40 Dignity',
    restore: { dignity: 40 },
  },
  antacid: {
    id: 'antacid',
    name: 'Universal Antacid',
    icon: '🧴',
    kind: 'consumable',
    price: 25,
    soldAt: ['alchemist'],
    desc: 'Removes all status effects',
    cureAll: true,
  },
  umbrella: {
    id: 'umbrella',
    name: 'Inside-Out Umbrella',
    icon: '☂️',
    kind: 'weapon',
    price: 60,
    soldAt: ['armorer'],
    desc: 'Opens at the worst possible moment.',
    power: 5,
    scaling: { audacity: 'D', reflexes: 'D' },
  },
  keyring: {
    id: 'keyring',
    name: 'Heavy Keyring',
    icon: '🔑',
    kind: 'weapon',
    price: 120,
    soldAt: ['armorer'],
    desc: 'Max Caffeine -10.',
    power: 9,
    scaling: { audacity: 'E' },
    maxMod: { caffeine: -10 },
  },
  highlighter: {
    id: 'highlighter',
    name: 'Yellow Highlighter',
    icon: '🖍️',
    kind: 'accessory',
    price: 80,
    soldAt: ['armorer'],
    desc: 'Accessory, max Patience +15',
    maxMod: { patience: 15 },
  },
  ...Object.fromEntries(GEAR.map((g) => [g.id, g])),
  // One of a Kind: campaign rewards (data/campaign.ts). Never sold or dropped.
  chairBell: {
    id: 'chairBell',
    name: "The Chair's Desk Bell",
    icon: '🛎️',
    kind: 'weapon',
    price: 40, // One of a Kind x10: sells for 200
    soldAt: [],
    power: 6,
    scaling: { smallTalk: 'S', bureaucratese: 'A' },
    desc: 'Ding. Order. 15% chance to inflict a status; 30% chance that one enemy misses its first turn (not bosses).',
    effect: 'statusHits',
  },
};

export const GEAR_IDS = GEAR.map((g) => g.id);

/** Grade text for a weapon, e.g. "Audacity A · Reflexes B". */
export function gearSummary(it: ItemDef, statName: (id: AttrId) => string): string {
  if (it.scaling) {
    const parts = Object.entries(it.scaling).map(([k, g]) => `${tr(statName(k as AttrId))} ${g}`);
    return `Power ${it.power} · ${parts.join(', ')}. ${it.desc}`;
  }
  if (it.attrBonus) {
    const parts = Object.entries(it.attrBonus).map(([k, v]) => `${tr(statName(k as AttrId))} +${v}`);
    return `${parts.join(', ')}. ${tr(it.desc)}`;
  }
  return it.desc;
}

export const FIST_POWER = 4; // [deviation] spec said 2; raised so level-1 fights stay short
export const CONSUMABLE_IDS = Object.values(ITEMS)
  .filter((i) => i.kind === 'consumable')
  .map((i) => i.id);

/** Small deterministic hash, so a shop's rotating stock is stable for a day. */
function hash(s: string): number {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619);
  return x >>> 0;
}

/** Gear an Armorer has on a given day: 3 weapons and 3 accessories, rotating. */
export const GEAR_PER_DAY = { weapon: 3, accessory: 3 };
function rotatingGear(seed: string): string[] {
  const out: string[] = [];
  for (const kind of ['weapon', 'accessory'] as const) {
    const pool = GEAR.filter((g) => g.kind === kind).map((g) => g.id);
    pool.sort((a, b) => hash(seed + a) - hash(seed + b));
    out.push(...pool.slice(0, GEAR_PER_DAY[kind]));
  }
  return out;
}

/** What a shop sells and at what price, given its category and real-world kind. `seed` (place id + day) rotates gear. */
export function shopStock(type: PlaceType, kind?: string, seed = ''): { item: ItemDef; price: number }[] {
  const prof = kind ? SHOP_PROFILES[kind] : undefined;
  let ids: string[];
  if (prof?.stock) ids = prof.stock;
  else {
    ids = Object.values(ITEMS).filter((i) => i.soldAt.includes(type) && !GEAR_IDS.includes(i.id)).map((i) => i.id);
    if (type === 'armorer') ids.push(...rotatingGear(seed));
  }
  return ids.map((id) => ITEMS[id]).filter(Boolean).map((item) => ({
    item,
    price: cost(item.price * (prof?.priceMult ?? 1) * (prof?.specials?.[item.id] ?? 1)),
  }));
}
