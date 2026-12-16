/** Daily Hostile Zones: themed mini-dungeons. All numbers here are MVP defaults, tune freely. */

export const ZONE_RULES = {
  cellSize: 500, // metres: the world is split in cells, each may hold one zone per day
  chancePerCell: 0.5, // about 2 zones per km²
  revealDist: 200, // zones are hidden until you walk this close
  enterRange: 60, // metres from the centre to start a run
  radius: 60, // drawn circle on the map
  waves: 3, // the last wave is the boss
  retryMs: 30 * 60 * 1000, // after leaving, fleeing or losing, the zone resets and needs this long
};

export interface ZoneTheme {
  key: string;
  /** Real-world kinds (from OSM) this theme likes to sit on. Empty = generic, used anywhere. */
  kinds: string[];
  names: string[];
  enemies: string[]; // regular enemy ids used in waves 1-2, filtered by level band (enemiesForLevel)
  boss: { id: string; name?: string; icon?: string }; // name = elite version of a regular enemy
  intro: string;
}

export const ZONE_THEMES: ZoneTheme[] = [
  {
    key: 'carpark',
    kinds: ['Parking'],
    names: ['Car Park of the Eternal Search', 'Double-Parked Purgatory', 'The SUV Nesting Grounds'],
    enemies: ['scooter', 'dogOwner', 'salesman', 'leafBlower', 'clipboard', 'warden', 'rider', 'convoy', 'scooterPile', 'splashDriver', 'pram', 'redLight', 'surge'],
    boss: { id: 'attendant' },
    intro: 'Engines idle. Hazard lights blink in unison. Someone is "just stopping for a second".',
  },
  {
    key: 'park',
    kinds: ['Park'],
    names: ['Park of Unleashed Dogs', 'The Bench Wars', 'Pigeon Parliament'],
    enemies: ['dogOwner', 'pigeon', 'scooter', 'leafBlower', 'gymBro', 'influencer', 'rider', 'cryptoBro', 'tourGuide', 'scooterPile', 'seagull', 'pram', 'diyNeighbour', 'redLight', 'podcaster', 'mascot'],
    boss: { id: 'pigeon', name: 'Pigeon Godfather', icon: '🦅' },
    intro: 'The grass is technically green. The benches are technically taken.',
  },
  {
    key: 'industrial',
    kinds: ['Industrial area'],
    names: ['Call Centre Outlet Village', 'The Loading Bay of Despair', 'Warehouse of Lost Parcels'],
    enemies: ['salesman', 'totem', 'scooter', 'clipboard', 'gymBro', 'groupAdmin', 'rider', 'founder', 'scooterPile', 'speakerphone', 'diyNeighbour', 'realtor', 'robot'],
    boss: { id: 'salesman', name: 'Regional Sales Manager', icon: '💼' },
    intro: 'A sign says "Visitors welcome". A second sign says "No visitors".',
  },
  {
    key: 'roadworks',
    kinds: [],
    names: ['Roadworks Labyrinth', 'The Eternal Detour', 'Temporary Traffic Light Since 2017'],
    enemies: ['scooter', 'totem', 'pigeon', 'leafBlower', 'gymBro', 'warden', 'rider', 'convoy', 'scooterPile', 'splashDriver', 'seagull', 'diyNeighbour', 'redLight', 'robot'],
    boss: { id: 'totem', name: 'Permit Office Monolith', icon: '🚧' },
    intro: 'Orange fences everywhere. Nobody is working. The noise is constant anyway.',
  },
  {
    key: 'promo',
    kinds: [],
    names: ['Promo Stand Gauntlet', 'Flyer Alley', 'Survey Corner'],
    enemies: ['salesman', 'dogOwner', 'pigeon', 'clipboard', 'influencer', 'cryptoBro', 'warden', 'founder', 'tourGuide', 'speakerphone', 'manager', 'realtor', 'podcaster', 'mascot', 'surge'],
    boss: { id: 'salesman', name: 'Fibre Optic Evangelist', icon: '📡' },
    intro: '"Do you have a minute for the planet / your bills / a free gift?"',
  },
  {
    key: 'queue',
    kinds: [],
    names: ['The Queue That Never Ends', 'Ticket Dispenser Shrine', 'Waiting Room Wastes'],
    enemies: ['totem', 'salesman', 'dogOwner', 'clipboard', 'influencer', 'groupAdmin', 'warden', 'founder', 'tourGuide', 'speakerphone', 'manager', 'podcaster', 'robot'],
    boss: { id: 'totem', name: 'Number 0 (Out of Order)', icon: '🧾' },
    intro: 'Everyone holds a number. Nobody knows who is next. Least of all the display.',
  },
];

export const ZONE_THEME_BY_KEY: Record<string, ZoneTheme> = Object.fromEntries(ZONE_THEMES.map((t) => [t.key, t]));

/** Chest at the end of a cleared zone, on top of normal battle rewards. */
export const ZONE_CHEST = {
  coinsBase: 30,
  coinsPerLevel: 10,
  consumables: 2,
  equipmentChance: 0.5,
  equipment: ['umbrella', 'highlighter', 'keyring'],
  xpPerLevel: 15,
};
