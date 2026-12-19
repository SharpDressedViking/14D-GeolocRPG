import type { PlaceType, ResourceId } from '../types';

export interface PlaceDef {
  type: PlaceType;
  name: string;
  icon: string;
  desc: string;
  /** Interaction radius in metres. */
  radius: number;
}

export const PLACES: Record<PlaceType, PlaceDef> = {
  tavern: { type: 'tavern', name: 'Tavern', icon: '🍺', desc: 'Rest, quests and companions for hire.', radius: 25 },
  alchemist: { type: 'alchemist', name: 'Alchemist', icon: '⚗️', desc: 'Cures and antidotes.', radius: 25 },
  emporium: { type: 'emporium', name: 'Emporium', icon: '🛒', desc: 'Food for body and soul.', radius: 25 },
  armorer: { type: 'armorer', name: 'Armorer', icon: '🛠️', desc: 'Questionable equipment.', radius: 25 },
  guild: { type: 'guild', name: "Bureaucrats' Guild", icon: '🏛️', desc: 'Hand in quests, collect rewards.', radius: 25 },
  travel: { type: 'travel', name: 'Travel Node', icon: '🚏', desc: 'Something always happens here.', radius: 25 },
  hostile: { type: 'hostile', name: 'Hostile Zone', icon: '☠️', desc: 'Guaranteed trouble. Better loot.', radius: 50 },
};

export const COOLDOWNS_MS = {
  rest: 2 * 60 * 60 * 1000,
  travel: 60 * 60 * 1000,
  hostileWin: 30 * 60 * 1000,
  hostileRetreat: 5 * 60 * 1000, // [deviation] short grace period after fleeing/defeat so the zone does not re-trigger instantly
  tavernOffers: 2 * 60 * 60 * 1000,
};

/** Map OSM tags to a place type. Returns null for tags we don't use. */
export function placeTypeFromTags(tags: Record<string, string>): PlaceType | null {
  const a = tags.amenity;
  const s = tags.shop;
  if (a === 'cafe' || a === 'bar' || a === 'pub' || a === 'restaurant' || a === 'ice_cream' || s === 'ice_cream') return 'tavern';
  if (a === 'pharmacy' || s === 'chemist' || s === 'herbalist' || s === 'cosmetics' || s === 'medical_supply' || s === 'health_food') return 'alchemist';
  if (s === 'supermarket' || s === 'convenience' || s === 'bakery') return 'emporium';
  if (s === 'hardware' || s === 'doityourself' || s === 'tobacco' || s === 'stationery' || s === 'newsagent' || s === 'kiosk' || s === 'bicycle' || s === 'sports' || s === 'outdoor') return 'armorer';
  if (a === 'bank' || a === 'post_office') return 'guild';
  if (tags.highway === 'bus_stop' || tags.railway === 'station' || tags.public_transport === 'station') return 'travel';
  if (tags.landuse === 'industrial' || a === 'parking' || tags.leisure === 'park') return 'hostile';
  return null;
}

const KIND_LABELS: [string, string, string][] = [
  ['amenity', 'cafe', 'Café'], ['amenity', 'bar', 'Bar'], ['amenity', 'pub', 'Pub'],
  ['amenity', 'restaurant', 'Restaurant'], ['amenity', 'ice_cream', 'Ice cream'], ['shop', 'ice_cream', 'Ice cream'],
  ['amenity', 'pharmacy', 'Pharmacy'], ['shop', 'chemist', 'Chemist'], ['shop', 'herbalist', 'Herbalist'],
  ['shop', 'cosmetics', 'Perfumery'], ['shop', 'medical_supply', 'Medical supplies'], ['shop', 'health_food', 'Health food'],
  ['shop', 'supermarket', 'Supermarket'], ['shop', 'convenience', 'Convenience store'], ['shop', 'bakery', 'Bakery'],
  ['shop', 'hardware', 'Hardware store'], ['shop', 'doityourself', 'Hardware store'], ['shop', 'tobacco', 'Tobacconist'],
  ['shop', 'stationery', 'Stationery'], ['shop', 'newsagent', 'Newsstand'], ['shop', 'kiosk', 'Newsstand'],
  ['shop', 'bicycle', 'Bike shop'], ['shop', 'sports', 'Sports shop'], ['shop', 'outdoor', 'Sports shop'],
  ['amenity', 'bank', 'Bank'], ['amenity', 'post_office', 'Post office'],
  ['highway', 'bus_stop', 'Bus stop'], ['railway', 'station', 'Station'], ['public_transport', 'station', 'Station'],
  ['landuse', 'industrial', 'Industrial area'], ['amenity', 'parking', 'Parking'], ['leisure', 'park', 'Park'],
];

/** Human label of the real-world thing behind the tags (same priority as placeTypeFromTags). */
export function kindFromTags(tags: Record<string, string>): string | undefined {
  const type = placeTypeFromTags(tags);
  if (!type) return undefined;
  return KIND_LABELS.find(([k, v]) => tags[k] === v && placeTypeFromTags({ [k]: v }) === type)?.[2];
}

/** One option on a tavern's rest menu. `restore` = fraction of max restored per resource; cost scales with level. */
export interface RestTier {
  id: 'quick' | 'mid' | 'full';
  name: string;
  costPerLevel: number;
  restore: Record<ResourceId, number>;
}
type RestProfile = { label: string; tiers: [RestTier, RestTier, RestTier] };

const r = (dignity: number, caffeine: number, patience: number): Record<ResourceId, number> => ({ dignity, caffeine, patience });

/**
 * Rest menu by real-world kind. Every place has a cheap / mid / big option and restores everything a bit,
 * but each kind leans on its signature resource (Café ☕, Pub 🧘, Restaurant 🎩, Ice cream 🎩🧘, Bar ☕🧘).
 * Differences are mild on purpose: the top option is a full or near-full rest everywhere.
 */
export const REST_PROFILES: Record<string, RestProfile> = {
  'Café': { label: 'Café', tiers: [
    { id: 'quick', name: 'Espresso', costPerLevel: 4, restore: r(0.15, 0.35, 0.1) },
    { id: 'mid', name: 'Cappuccino & Cornetto', costPerLevel: 11, restore: r(0.35, 0.7, 0.3) },
    { id: 'full', name: 'Long Lazy Brunch', costPerLevel: 25, restore: r(1, 1, 1) },
  ] },
  Bar: { label: 'Bar', tiers: [
    { id: 'quick', name: 'Espresso at the Counter', costPerLevel: 4, restore: r(0.15, 0.35, 0.1) },
    { id: 'mid', name: 'Spritz & Crisps', costPerLevel: 11, restore: r(0.3, 0.3, 0.6) },
    { id: 'full', name: 'Aperitivo That Became Dinner', costPerLevel: 23, restore: r(0.9, 0.8, 1) },
  ] },
  Pub: { label: 'Pub', tiers: [
    { id: 'quick', name: 'Half Pint', costPerLevel: 5, restore: r(0.15, 0.1, 0.35) },
    { id: 'mid', name: 'Pint and a Moan', costPerLevel: 12, restore: r(0.35, 0.25, 0.7) },
    { id: 'full', name: 'Pub Quiz Night', costPerLevel: 25, restore: r(1, 1, 1) },
  ] },
  Restaurant: { label: 'Restaurant', tiers: [
    { id: 'quick', name: 'Bread Basket (Free-ish)', costPerLevel: 5, restore: r(0.3, 0.1, 0.15) },
    { id: 'mid', name: 'Proper Meal', costPerLevel: 13, restore: r(0.7, 0.3, 0.35) },
    { id: 'full', name: 'Five Courses and a Nap', costPerLevel: 26, restore: r(1, 1, 1) },
  ] },
  'Ice cream': { label: 'Gelateria', tiers: [
    { id: 'quick', name: 'Single Scoop', costPerLevel: 4, restore: r(0.25, 0.05, 0.25) },
    { id: 'mid', name: 'Two Flavours + Cream', costPerLevel: 10, restore: r(0.5, 0.15, 0.5) },
    { id: 'full', name: 'Family Tub on a Bench', costPerLevel: 22, restore: r(1, 0.6, 1) },
  ] },
};
/** The player's own Base (src/base.ts): same three options as an ordinary tavern for about a quarter of the price. */
export const BASE_REST_KIND = 'Home Base';
REST_PROFILES[BASE_REST_KIND] = { label: 'Base', tiers: [
  { id: 'quick', name: 'Nap on the Couch', costPerLevel: 1, restore: r(0.2, 0.2, 0.15) },
  { id: 'mid', name: 'Leftovers from the Fridge', costPerLevel: 3, restore: r(0.4, 0.4, 0.3) },
  { id: 'full', name: 'Your Own Bed', costPerLevel: 6, restore: r(1, 1, 1) },
] };
const DEFAULT_REST: RestProfile = { label: 'Rest', tiers: [
  { id: 'quick', name: 'Quick Snack', costPerLevel: 5, restore: r(0.2, 0.2, 0.15) },
  { id: 'mid', name: 'Proper Lunch', costPerLevel: 12, restore: r(0.4, 0.4, 0.3) },
  { id: 'full', name: 'Full Rest', costPerLevel: 25, restore: r(1, 1, 1) },
] };

/** How many rest options a tavern serves (fixed per place): rarest first, the last gets the rest. */
export const REST_MENU_ODDS: { size: number; p: number }[] = [
  { size: 3, p: 0.35 },
  { size: 1, p: 0.25 },
  { size: 2, p: 0.4 },
];

/** Companions for hire at a tavern each time its offers refresh (every 2 h): often nobody. */
export const HIRE_ODDS: { n: number; p: number }[] = [
  { n: 2, p: 0.1 },
  { n: 1, p: 0.4 },
  { n: 0, p: 0.5 },
];

export function restProfile(kind?: string): RestProfile {
  return (kind && REST_PROFILES[kind]) || DEFAULT_REST;
}
