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
  if (a === 'pharmacy' || s === 'chemist') return 'alchemist';
  if (s === 'supermarket' || s === 'convenience' || s === 'bakery') return 'emporium';
  if (s === 'hardware' || s === 'tobacco' || s === 'stationery') return 'armorer';
  if (a === 'bank' || a === 'post_office') return 'guild';
  if (tags.highway === 'bus_stop' || tags.railway === 'station' || tags.public_transport === 'station') return 'travel';
  if (tags.landuse === 'industrial' || a === 'parking' || tags.leisure === 'park') return 'hostile';
  return null;
}

const KIND_LABELS: [string, string, string][] = [
  ['amenity', 'cafe', 'Café'], ['amenity', 'bar', 'Bar'], ['amenity', 'pub', 'Pub'],
  ['amenity', 'restaurant', 'Restaurant'], ['amenity', 'ice_cream', 'Ice cream'], ['shop', 'ice_cream', 'Ice cream'],
  ['amenity', 'pharmacy', 'Pharmacy'], ['shop', 'chemist', 'Chemist'],
  ['shop', 'supermarket', 'Supermarket'], ['shop', 'convenience', 'Convenience store'], ['shop', 'bakery', 'Bakery'],
  ['shop', 'hardware', 'Hardware store'], ['shop', 'tobacco', 'Tobacconist'], ['shop', 'stationery', 'Stationery'],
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

type RestProfile = { label: string; restore: Record<ResourceId, number> };

/** Rest at a tavern: fraction of max restored, by real-world kind. Each kind has a signature resource, but restores everything a bit. */
export const REST_PROFILES: Record<string, RestProfile> = {
  'Café': { label: 'Espresso break', restore: { caffeine: 1, dignity: 0.6, patience: 0.5 } },
  Bar: { label: 'Espresso break', restore: { caffeine: 1, dignity: 0.6, patience: 0.5 } },
  Pub: { label: 'Pint and a moan', restore: { patience: 1, dignity: 0.6, caffeine: 0.5 } },
  Restaurant: { label: 'Proper meal', restore: { dignity: 1, caffeine: 0.6, patience: 0.5 } },
  'Ice cream': { label: 'Gelato therapy', restore: { dignity: 0.8, patience: 0.8, caffeine: 0.4 } },
};
const DEFAULT_REST: RestProfile = { label: 'Rest', restore: { dignity: 0.8, caffeine: 0.8, patience: 0.5 } };

export function restProfile(kind?: string): RestProfile {
  return (kind && REST_PROFILES[kind]) || DEFAULT_REST;
}
