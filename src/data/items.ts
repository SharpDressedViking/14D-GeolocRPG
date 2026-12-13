import type { PlaceType, ResourceId, Stats } from '../types';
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
}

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
    desc: 'Weapon, power 5',
    power: 5,
  },
  keyring: {
    id: 'keyring',
    name: 'Heavy Keyring',
    icon: '🔑',
    kind: 'weapon',
    price: 120,
    soldAt: ['armorer'],
    desc: 'Weapon, power 9, max Caffeine -10',
    power: 9,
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
};

export const FIST_POWER = 4; // [deviation] spec said 2; raised so level-1 fights stay short
export const CONSUMABLE_IDS = Object.values(ITEMS)
  .filter((i) => i.kind === 'consumable')
  .map((i) => i.id);

/** What a shop sells and at what price, given its category and real-world kind. */
export function shopStock(type: PlaceType, kind?: string): { item: ItemDef; price: number }[] {
  const prof = kind ? SHOP_PROFILES[kind] : undefined;
  const items = prof?.stock ? prof.stock.map((id) => ITEMS[id]) : Object.values(ITEMS).filter((i) => i.soldAt.includes(type));
  return items.map((item) => ({
    item,
    price: Math.max(1, Math.round(item.price * (prof?.priceMult ?? 1) * (prof?.specials?.[item.id] ?? 1))),
  }));
}
