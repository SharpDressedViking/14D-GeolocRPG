// Mild per-subtype differences inside a place category, keyed by Poi.kind (see kindFromTags).
import type { PlaceType, QuestKind } from '../types';

export interface ShopProfile {
  /** Item ids on sale. Omitted = the category's default stock (ItemDef.soldAt). */
  stock?: string[];
  /** Price multiplier for everything. */
  priceMult?: number;
  /** Extra per-item multipliers (specialties). */
  specials?: Record<string, number>;
  blurb: string;
}

export const SHOP_PROFILES: Record<string, ShopProfile> = {
  Supermarket: { priceMult: 0.9, blurb: 'Big trolleys, small discounts.' },
  'Convenience store': { priceMult: 1.2, stock: ['espresso', 'croissant', 'chamomile', 'antacid'], blurb: 'Open late. Priced accordingly.' },
  Bakery: { stock: ['croissant', 'espresso'], specials: { croissant: 0.7 }, blurb: 'Croissants fresh-ish from the oven.' },
  Pharmacy: { specials: { ibuprofen: 0.85 }, blurb: 'A queue, a number, a lecture.' },
  Chemist: { stock: ['antacid', 'chamomile'], specials: { antacid: 0.8 }, blurb: 'Soaps, remedies, herbal optimism.' },
  'Hardware store': { stock: ['umbrella', 'keyring', 'bikeChain', 'antenna', 'entitlement', 'spikedCase', 'gymHoodie'], specials: { keyring: 0.85 }, blurb: 'Everything heavy, nothing explained.' },
  Tobacconist: { stock: ['umbrella', 'highlighter', 'espresso', 'newspaper', 'lottery'], priceMult: 1.1, blurb: 'Umbrellas on rainy days, stamps, gossip.' },
  Herbalist: { stock: ['chamomile', 'antacid'], specials: { chamomile: 0.8 }, blurb: 'Teas for every ailment, including the ones you do not have.' },
  Perfumery: { stock: ['antacid', 'chamomile', 'ibuprofen'], priceMult: 1.15, blurb: 'Smells expensive. Is expensive.' },
  Newsstand: { stock: ['newspaper', 'lottery', 'espresso', 'highlighter'], specials: { newspaper: 0.8 }, blurb: 'Headlines, scratch cards and opinions, all free except the first two.' },
  'Bike shop': { stock: ['bikeChain', 'handlebar', 'antenna', 'runningShoes', 'fitnessTracker'], specials: { bikeChain: 0.85 }, blurb: 'Grease on everything, including the owner.' },
  'Sports shop': { stock: ['gymHoodie', 'runningShoes', 'fitnessTracker', 'brassRings', 'trolley', 'headphones'], blurb: 'Gear for the active lifestyle you will start on Monday.' },
  Stationery: { stock: ['highlighter', 'umbrella', 'orgChart', 'stapler', 'redPen', 'lanyard', 'businessCards'], specials: { highlighter: 0.75 }, blurb: 'Smells of new notebooks.' },
};

/** Guild hand-in bonuses (multipliers on quest rewards handed in here). */
export const GUILD_BONUS: Record<string, { coins: number; xp: number; label: string }> = {
  Bank: { coins: 1.1, xp: 1, label: '+10% coins on hand-in' },
  'Post office': { coins: 1, xp: 1.1, label: '+10% XP on hand-in' },
};

/** Which quests a giver prefers: relative weights. Unknown kinds = equal weights. */
export const QUEST_GIVERS: Record<string, { weights: Partial<Record<QuestKind, number>>; intro: string }> = {
  'Café': { weights: { delivery: 3, errands: 3, pestControl: 1, zoneClearing: 1, patrol: 2, bounty: 1 }, intro: 'The barista slides a note under your cup.' },
  Bar: { weights: { delivery: 3, errands: 3, pestControl: 1, zoneClearing: 1, patrol: 1, bounty: 1 }, intro: 'The barista slides a note under your cup.' },
  Pub: { weights: { pestControl: 3, zoneClearing: 3, bounty: 3, delivery: 1, errands: 1, patrol: 1 }, intro: 'A regular leans over: "You look like you can fight."' },
  Restaurant: { weights: { delivery: 4, errands: 2, pestControl: 1, zoneClearing: 1, patrol: 1, bounty: 1 }, intro: 'The chef needs things moved. Quickly. Hot.' },
  'Ice cream': { weights: { errands: 3, delivery: 2, pestControl: 2, zoneClearing: 1, patrol: 2, bounty: 1 }, intro: 'The gelato maker has a list. And a grudge.' },
  'Post office': { weights: { delivery: 1 }, intro: 'Window 3 is open. Window 3 has a job for you.' },
  Bank: { weights: { zoneClearing: 2, pestControl: 2, bounty: 2, errands: 1 }, intro: 'A clerk mentions some "overdue accounts".' },
};

/** Delivery cargo by destination type: what you carry depends on where it goes. */
export const DELIVERY_CARGO: Partial<Record<PlaceType, string[]>> = {
  tavern: ['a crate of lemons', 'a replacement coffee grinder part', 'a box of paper straws nobody wanted'],
  alchemist: ['a sealed prescription', 'a cooler bag of something "temperature sensitive"'],
  emporium: ['a pallet note signed in blood (it is ketchup)', 'a lost loyalty card'],
  armorer: ['a bag of assorted screws', 'a single, very important hinge'],
  guild: ['a registered letter', 'a stack of forms in triplicate', 'a parcel with "FRAGILE" written six times'],
  travel: ['a forgotten umbrella', 'a lost-and-found backpack'],
};
