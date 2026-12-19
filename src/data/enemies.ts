import type { StatusId } from '../types';

export interface EnemyMove {
  name: string;
  chance: number;
  damageMult: number; // 0 = no damage
  status?: StatusId;
  drainPatience?: number;
  stealCoinsPct?: number;
  /** Hits the whole party (damage, drain and status for each). */
  aoe?: boolean;
  /** Restores this share of its own max Dignity. */
  healSelfPct?: number;
  /** Status on itself: pumped (+20% damage) or dugIn (-30% damage taken). */
  selfStatus?: 'pumped' | 'dugIn';
}

export interface EnemyDef {
  id: string;
  name: string;
  plural: string;
  icon: string;
  hp: number; // Dignity at level 1
  power: number;
  defense: number;
  speed: number; // initiative base, comparable to Caffeine
  xp: number; // at level 1
  /** Signature move. `chance` = how often the enemy uses a move instead of a plain attack. */
  special: EnemyMove;
  /** Zone bosses: extra moves, picked at random together with `special`. */
  moves?: EnemyMove[];
  /** Zone bosses: once, when they drop to half Dignity, they get angrier (+20% damage). */
  enrage?: { name: string; line: string };
  boss?: boolean;
  /** Unique boss that only appears in the last wave of a Hostile Zone. */
  zoneBoss?: boolean;
  /** Campaign enemy (data/campaign.ts): only met in its story step. */
  story?: boolean;
  /** Zone themes (data/zones.ts keys) this boss guards. */
  themes?: string[];
  /** Level band where it roams (see ENEMY_TIERS). Bosses ignore it. */
  tier: number;
  line: string; // flavour text when it appears
}

/**
 * Level bands. Bands overlap by two levels so the cast changes gradually.
 * New enemies keep base stats and XP close to tier 1: per-level scaling (enemyScale) does the rest,
 * so tiers change who you meet, not the balance.
 */
export const ENEMY_TIERS = [
  { tier: 1, name: 'Street', min: 1, max: 9 },
  { tier: 2, name: 'Neighbourhood', min: 8, max: 17 },
  { tier: 3, name: 'Downtown', min: 16, max: 25 },
  { tier: 4, name: 'Metropolis', min: 24, max: 33 },
];

export const ENEMIES: Record<string, EnemyDef> = {
  salesman: {
    id: 'salesman',
    name: 'Phone Contract Salesman',
    plural: 'Phone Contract Salesmen',
    icon: '📱',
    hp: 16,
    power: 1,
    defense: 1,
    speed: 50,
    xp: 12,
    special: { name: 'Unmissable Offer', chance: 0.35, damageMult: 0, drainPatience: 12, status: 'exhaustion' },
    tier: 1,
    line: '"Sir, madam, just two minutes of your time!"',
  },
  pigeon: {
    id: 'pigeon',
    name: 'Veteran Pigeon',
    plural: 'Veteran Pigeons',
    icon: '🐦',
    hp: 10,
    power: 2,
    defense: 0,
    speed: 85,
    xp: 8,
    special: { name: 'Aerial Bombardment', chance: 0.3, damageMult: 0.5, status: 'embarrassed' },
    tier: 1,
    line: 'It has seen things. It fears nothing.',
  },
  totem: {
    id: 'totem',
    name: 'Totem of Expired Queue Tickets',
    plural: 'Totems of Expired Queue Tickets',
    icon: '🎫',
    hp: 26,
    power: 1,
    defense: 2,
    speed: 20,
    xp: 15,
    special: { name: 'Now Serving 47', chance: 0.35, damageMult: 0.3, status: 'exhaustion' },
    tier: 1,
    line: 'Your number is 112. It is serving 46.',
  },
  dogOwner: {
    id: 'dogOwner',
    name: 'Dog Owner Without a Bag',
    plural: 'Dog Owners Without a Bag',
    icon: '🐕',
    hp: 18,
    power: 2,
    defense: 1,
    speed: 50,
    xp: 12,
    special: { name: 'Sidewalk Mine', chance: 0.3, damageMult: 1.0, status: 'embarrassed' },
    tier: 1,
    line: '"He usually doesn\'t do that."',
  },
  scooter: {
    id: 'scooter',
    name: 'Sidewalk E-Scooter Rider',
    plural: 'Sidewalk E-Scooter Riders',
    icon: '🛴',
    hp: 14,
    power: 3,
    defense: 1,
    speed: 80,
    xp: 12,
    special: { name: 'Hit and Run', chance: 0.3, damageMult: 1.2, status: 'backPain' },
    tier: 1,
    line: 'Silent. Fast. On the pavement.',
  },
  speakerphone: {
    id: 'speakerphone',
    name: 'Speakerphone Caller on the Bus',
    plural: 'Speakerphone Callers on the Bus',
    icon: '📢',
    hp: 16, power: 1, defense: 1, speed: 45, xp: 12, tier: 1,
    special: { name: 'Hands-Free Monologue', chance: 0.35, damageMult: 0, drainPatience: 12, status: 'exhaustion' },
    line: '"NO, MARIO, THE OTHER PHARMACY." The whole bus now knows about Mario\'s rash.',
  },
  seagull: {
    id: 'seagull',
    name: 'Seagull Eyeing Your Sandwich',
    plural: 'Seagulls Eyeing Your Sandwich',
    icon: '🥪',
    hp: 11, power: 2, defense: 0, speed: 90, xp: 9, tier: 1,
    special: { name: 'Dive-Bomb Snack Raid', chance: 0.3, damageMult: 0.6, stealCoinsPct: 3 },
    line: 'The pigeons work for it now. It answers to no one.',
  },
  splashDriver: {
    id: 'splashDriver',
    name: 'Puddle-Seeking Driver',
    plural: 'Puddle-Seeking Drivers',
    icon: '🚗',
    hp: 18, power: 3, defense: 1, speed: 65, xp: 13, tier: 1,
    special: { name: 'Tidal Wave', chance: 0.3, damageMult: 1.0, status: 'embarrassed' },
    line: 'It has not rained in a week. He found the one puddle anyway.',
  },
  attendant: {
    id: 'attendant',
    name: 'Unlicensed Parking Attendant',
    plural: 'Unlicensed Parking Attendants',
    icon: '🅿️',
    hp: 45,
    power: 2,
    defense: 2,
    speed: 55,
    xp: 45,
    special: { name: 'Coin for the Spot', chance: 0.4, damageMult: 0.6, stealCoinsPct: 5, status: 'heatwave' },
    moves: [
      { name: 'Reverse, Reverse, Keep Going...', chance: 1, damageMult: 1.4, status: 'backPain' },
      { name: 'Whistle for the Cousins', chance: 1, damageMult: 0.5, aoe: true, status: 'embarrassed' },
    ],
    enrage: { name: 'This Is MY Street', line: 'He takes off the hi-vis vest. This is personal now.' },
    boss: true,
    zoneBoss: true,
    themes: ['carpark', 'roadworks'],
    tier: 1,
    line: '"Hey boss, I\'ll keep an eye on it for you..."',
  },

  // ---------- tier 2: Neighbourhood (Lv 8-17) ----------
  influencer: {
    id: 'influencer',
    name: 'Influencer Filming a Reel',
    plural: 'Influencers Filming Reels',
    icon: '🤳',
    hp: 14, power: 2, defense: 0, speed: 70, xp: 11, tier: 2,
    special: { name: 'Like and Subscribe', chance: 0.35, damageMult: 0, drainPatience: 10, status: 'embarrassed' },
    line: '"Can you move? You\'re in my shot. Actually, stay. Do something weird."',
  },
  leafBlower: {
    id: 'leafBlower',
    name: 'Leaf Blower Guy',
    plural: 'Leaf Blower Guys',
    icon: '🍂',
    hp: 20, power: 2, defense: 1, speed: 45, xp: 12, tier: 2,
    special: { name: 'Sunday, 7 AM', chance: 0.3, damageMult: 0.8, status: 'exhaustion' },
    line: 'He is moving one leaf from left to right. At 110 decibels.',
  },
  gymBro: {
    id: 'gymBro',
    name: 'Gym Bro Who Won\'t Share the Bench',
    plural: 'Gym Bros Who Won\'t Share the Bench',
    icon: '💪',
    hp: 22, power: 3, defense: 2, speed: 40, xp: 13, tier: 2,
    special: { name: 'Unsolicited Form Check', chance: 0.3, damageMult: 1.3, status: 'backPain' },
    line: '"Bro. Bro. You\'re lifting with your back, bro."',
  },
  clipboard: {
    id: 'clipboard',
    name: 'Charity Clipboard Ambassador',
    plural: 'Charity Clipboard Ambassadors',
    icon: '📋',
    hp: 16, power: 1, defense: 1, speed: 65, xp: 11, tier: 2,
    special: { name: 'Just Your Bank Details', chance: 0.35, damageMult: 0, drainPatience: 8, stealCoinsPct: 3 },
    line: '"Hi! Do you like the planet? Great! Sign here. And here."',
  },
  diyNeighbour: {
    id: 'diyNeighbour',
    name: 'Neighbour Drilling on Sunday',
    plural: 'Neighbours Drilling on Sunday',
    icon: '🔨',
    hp: 21, power: 2, defense: 2, speed: 35, xp: 13, tier: 2,
    special: { name: 'Just One More Hole', chance: 0.3, damageMult: 0.8, status: 'exhaustion' },
    line: 'Nine months of renovation. The shelf is still not up.',
  },
  manager: {
    id: 'manager',
    name: 'Customer Who Wants the Manager',
    plural: 'Customers Who Want the Manager',
    icon: '🙋',
    hp: 18, power: 2, defense: 1, speed: 50, xp: 12, tier: 2,
    special: { name: 'I Know My Rights', chance: 0.35, damageMult: 0.3, drainPatience: 12, status: 'embarrassed' },
    line: '"I\'ve been a loyal customer since this morning."',
  },
  pram: {
    id: 'pram',
    name: 'Double-Wide Pram Phalanx',
    plural: 'Double-Wide Pram Phalanxes',
    icon: '🚼',
    hp: 20, power: 3, defense: 2, speed: 30, xp: 13, tier: 2,
    special: { name: 'Ankle Check', chance: 0.3, damageMult: 1.2, status: 'backPain' },
    line: 'Two prams, side by side, full pavement width. They will not yield.',
  },

  // ---------- tier 3: Downtown (Lv 16-25) ----------
  rider: {
    id: 'rider',
    name: 'Food Delivery Rider on the Pavement',
    plural: 'Food Delivery Riders on the Pavement',
    icon: '🛵',
    hp: 13, power: 3, defense: 0, speed: 90, xp: 12, tier: 3,
    special: { name: 'Your Order Is Late', chance: 0.3, damageMult: 1.3, status: 'backPain' },
    line: 'The insulated backpack is the size of a fridge. It is coming at you.',
  },
  groupAdmin: {
    id: 'groupAdmin',
    name: 'Condo WhatsApp Group Admin',
    plural: 'Condo WhatsApp Group Admins',
    icon: '💬',
    hp: 18, power: 2, defense: 1, speed: 55, xp: 12, tier: 3,
    special: { name: '@everyone', chance: 0.35, damageMult: 0, drainPatience: 14, status: 'exhaustion' },
    line: '"Whoever left the bins open: WE KNOW WHO YOU ARE." (247 unread)',
  },
  warden: {
    id: 'warden',
    name: 'Self-Appointed Traffic Warden',
    plural: 'Self-Appointed Traffic Wardens',
    icon: '🦺',
    hp: 24, power: 2, defense: 2, speed: 35, xp: 13, tier: 3,
    special: { name: 'Unofficial Fine', chance: 0.3, damageMult: 0.5, stealCoinsPct: 4, status: 'heatwave' },
    line: 'The vest is from a 2009 marathon. The authority is entirely self-issued.',
  },
  cryptoBro: {
    id: 'cryptoBro',
    name: 'Crypto Bro',
    plural: 'Crypto Bros',
    icon: '📈',
    hp: 15, power: 2, defense: 0, speed: 70, xp: 11, tier: 3,
    special: { name: 'To the Moon', chance: 0.35, damageMult: 0.4, drainPatience: 10, status: 'embarrassed' },
    line: '"Have you heard of Dogecoin\'s cousin? Get in early. Like, now."',
  },
  realtor: {
    id: 'realtor',
    name: 'Estate Agent With a "Cosy" Studio',
    plural: 'Estate Agents With "Cosy" Studios',
    icon: '🏠',
    hp: 17, power: 2, defense: 1, speed: 60, xp: 12, tier: 3,
    special: { name: 'Agency Fee', chance: 0.3, damageMult: 0.4, stealCoinsPct: 5, status: 'heatwave' },
    line: '"Fourteen square metres, but the shower is IN the kitchen. Very efficient."',
  },
  podcaster: {
    id: 'podcaster',
    name: 'Podcast Bro Recording Live',
    plural: 'Podcast Bros Recording Live',
    icon: '🎙️',
    hp: 16, power: 1, defense: 1, speed: 50, xp: 11, tier: 3,
    special: { name: 'Three-Hour Episode', chance: 0.35, damageMult: 0, drainPatience: 15, status: 'exhaustion' },
    line: '"Quick question, just a quick one, it\'s actually a two-part question..."',
  },
  redLight: {
    id: 'redLight',
    name: 'Cyclist Who Ignores Red Lights',
    plural: 'Cyclists Who Ignore Red Lights',
    icon: '🚴',
    hp: 14, power: 3, defense: 0, speed: 85, xp: 12, tier: 3,
    special: { name: 'The Rules Are for Cars', chance: 0.3, damageMult: 1.2, status: 'backPain' },
    line: 'Lycra. Clip-in shoes. A deep personal grudge against the highway code.',
  },

  // ---------- tier 4: Metropolis (Lv 24-33) ----------
  founder: {
    id: 'founder',
    name: 'Coworking Startup Founder',
    plural: 'Coworking Startup Founders',
    icon: '🚀',
    hp: 17, power: 2, defense: 1, speed: 60, xp: 12, tier: 4,
    special: { name: 'Disruptive Pitch Deck', chance: 0.35, damageMult: 0, drainPatience: 15, status: 'exhaustion' },
    line: '"It\'s like Uber, but for queueing. We\'re pre-revenue. And pre-product."',
  },
  scooterPile: {
    id: 'scooterPile',
    name: 'Heap of Rental Scooters',
    plural: 'Heaps of Rental Scooters',
    icon: '🛴',
    hp: 28, power: 2, defense: 3, speed: 15, xp: 13, tier: 4,
    special: { name: 'Domino Collapse', chance: 0.3, damageMult: 1.0, status: 'backPain' },
    line: 'Twelve scooters, three companies, one doorway. None of them are charged.',
  },
  tourGuide: {
    id: 'tourGuide',
    name: 'Tour Group Following an Umbrella',
    plural: 'Tour Groups Following Umbrellas',
    icon: '🚩',
    hp: 20, power: 2, defense: 1, speed: 30, xp: 12, tier: 4,
    special: { name: 'Sudden Full Stop', chance: 0.3, damageMult: 0.7, status: 'embarrassed' },
    line: 'Forty people, one raised umbrella, zero awareness of the pavement.',
  },
  convoy: {
    id: 'convoy',
    name: 'Wedding Convoy Horn Section',
    plural: 'Wedding Convoy Horn Sections',
    icon: '🎉',
    hp: 15, power: 3, defense: 1, speed: 75, xp: 11, tier: 4,
    special: { name: 'Victory Lap', chance: 0.3, damageMult: 1.1, status: 'heatwave' },
    line: 'Honk. Honk-honk. HONK. Third lap of the roundabout.',
  },
  surge: {
    id: 'surge',
    name: 'Ride-Hailing Surge Price',
    plural: 'Ride-Hailing Surge Prices',
    icon: '💸',
    hp: 14, power: 2, defense: 0, speed: 80, xp: 11, tier: 4,
    special: { name: '4.7x Demand Is High', chance: 0.3, damageMult: 0.5, stealCoinsPct: 5, status: 'heatwave' },
    line: 'It is raining. The price knows. The price always knows.',
  },
  robot: {
    id: 'robot',
    name: 'Delivery Robot Stuck on a Kerb',
    plural: 'Delivery Robots Stuck on Kerbs',
    icon: '🤖',
    hp: 26, power: 2, defense: 3, speed: 15, xp: 13, tier: 4,
    special: { name: 'Please Help Me, Human', chance: 0.35, damageMult: 0, drainPatience: 12, status: 'embarrassed' },
    line: 'It beeps at the kerb. It beeps at you. It is somehow your fault.',
  },
  mascot: {
    id: 'mascot',
    name: 'Brand Mascot Handing Out Samples',
    plural: 'Brand Mascots Handing Out Samples',
    icon: '🐻',
    hp: 19, power: 2, defense: 1, speed: 45, xp: 12, tier: 4,
    special: { name: 'Mandatory Hug', chance: 0.3, damageMult: 0.9, status: 'embarrassed' },
    line: 'A two-metre foam bear wants you to try a new energy drink. Now. Hug included.',
  },
  // ---------- Hostile Zone bosses: only in the last wave of a zone (one per theme and tier) ----------
  // Base stats ~3.5x a regular enemy; per-level scaling and party size do the rest.
  pigeonDon: {
    id: 'pigeonDon', name: 'The Pigeon Godfather', plural: 'Pigeon Godfathers', icon: '🦅',
    hp: 40, power: 2, defense: 1, speed: 65, xp: 45, tier: 1, boss: true, zoneBoss: true, themes: ['park', 'promo'],
    special: { name: 'Squadron Bombardment', chance: 0.4, damageMult: 0.5, aoe: true, status: 'embarrassed' },
    moves: [
      { name: 'An Offer You Can\'t Refuse', chance: 1, damageMult: 0.4, stealCoinsPct: 5, drainPatience: 10 },
      { name: 'Breadcrumb Tribute', chance: 1, damageMult: 0, healSelfPct: 0.15 },
    ],
    enrage: { name: 'Family Business', line: 'Forty pigeons land on the railing. Nobody coos.' },
    line: 'It has a scar, a limp and a reputation. The other pigeons kiss its claw.',
  },
  ticketOracle: {
    id: 'ticketOracle', name: 'Ticket Dispenser Oracle', plural: 'Ticket Dispenser Oracles', icon: '🧾',
    hp: 50, power: 2, defense: 2, speed: 35, xp: 45, tier: 1, boss: true, zoneBoss: true, themes: ['queue', 'industrial'],
    special: { name: 'Now Serving Number 0', chance: 0.4, damageMult: 0.3, aoe: true, status: 'exhaustion' },
    moves: [
      { name: 'Paper Jam', chance: 1, damageMult: 1.3, status: 'backPain' },
      { name: 'Out of Order (Rebooting)', chance: 1, damageMult: 0, healSelfPct: 0.1, selfStatus: 'dugIn' },
    ],
    enrage: { name: 'Number Overflow', line: 'The display shows 999. Then -1. Then a skull.' },
    line: 'It prints tickets nobody asked for. It has never once called a number.',
  },

  // tier 2: Neighbourhood
  condoPresident: {
    id: 'condoPresident', name: 'Condo Board President', plural: 'Condo Board Presidents', icon: '🏛️',
    hp: 65, power: 3, defense: 2, speed: 45, xp: 45, tier: 2, boss: true, zoneBoss: true, themes: ['queue', 'roadworks'],
    special: { name: 'Extraordinary General Assembly', chance: 0.45, damageMult: 0.3, aoe: true, drainPatience: 8, status: 'exhaustion' },
    moves: [
      { name: 'Fine for Your Balcony Plants', chance: 1, damageMult: 0.7, stealCoinsPct: 5 },
      { name: 'Point of Order', chance: 1, damageMult: 1.3, status: 'embarrassed' },
    ],
    enrage: { name: 'Motion Carried', line: '"All in favour? Me. Motion carried."' },
    line: 'Re-elected unopposed for 22 years. Nobody else goes to the meetings.',
  },
  salesBoss: {
    id: 'salesBoss', name: 'Regional Sales Manager', plural: 'Regional Sales Managers', icon: '💼',
    hp: 60, power: 3, defense: 2, speed: 60, xp: 45, tier: 2, boss: true, zoneBoss: true, themes: ['industrial', 'promo'],
    special: { name: 'Quarterly Targets', chance: 0.45, damageMult: 0.6, aoe: true, status: 'exhaustion' },
    moves: [
      { name: 'Aggressive Upsell', chance: 1, damageMult: 0.5, drainPatience: 15, status: 'embarrassed' },
      { name: 'Motivational Speech', chance: 1, damageMult: 0, selfStatus: 'pumped', healSelfPct: 0.1 },
    ],
    enrage: { name: 'End of Quarter', line: '"Nobody goes home until we hit the number."' },
    line: 'Lanyard, quarter-zip, a headset he never takes off. He has a funnel and you are in it.',
  },
  dogPack: {
    id: 'dogPack', name: 'Owner of Seven Unleashed Dogs', plural: 'Owners of Seven Unleashed Dogs', icon: '🐺',
    hp: 60, power: 4, defense: 1, speed: 65, xp: 45, tier: 2, boss: true, zoneBoss: true, themes: ['park', 'carpark'],
    special: { name: 'Release the Hounds', chance: 0.45, damageMult: 0.6, aoe: true },
    moves: [
      { name: '"They\'re Friendly!"', chance: 1, damageMult: 1.4, status: 'embarrassed' },
      { name: 'Tangled Leads', chance: 1, damageMult: 0.6, aoe: true, status: 'backPain' },
    ],
    enrage: { name: 'He Never Does This', line: 'The smallest dog snaps its lead. The owner shrugs.' },
    line: 'Seven dogs, zero leads, one man shouting names that none of them answer to.',
  },

  // tier 3: Downtown
  permitMonolith: {
    id: 'permitMonolith', name: 'Permit Office Monolith', plural: 'Permit Office Monoliths', icon: '🚧',
    hp: 80, power: 2, defense: 3, speed: 30, xp: 45, tier: 3, boss: true, zoneBoss: true, themes: ['roadworks', 'queue'],
    special: { name: 'Form in Triplicate', chance: 0.45, damageMult: 0.3, aoe: true, drainPatience: 12 },
    moves: [
      { name: 'Missing Stamp', chance: 1, damageMult: 1.4, status: 'exhaustion' },
      { name: 'Closed for Lunch', chance: 1, damageMult: 0, healSelfPct: 0.2, selfStatus: 'dugIn' },
    ],
    enrage: { name: 'Come Back on Tuesday', line: 'A shutter slams down. Somewhere, a stamp is inked.' },
    line: 'A concrete block with a counter window. Open Tuesdays 10:00 to 10:15.',
  },
  megaInfluencer: {
    id: 'megaInfluencer', name: 'Influencer With a Ring Light Army', plural: 'Influencers With Ring Light Armies', icon: '🌟',
    hp: 55, power: 3, defense: 1, speed: 75, xp: 45, tier: 3, boss: true, zoneBoss: true, themes: ['park', 'promo'],
    special: { name: 'Going Live', chance: 0.45, damageMult: 0.5, aoe: true, status: 'embarrassed' },
    moves: [
      { name: 'Cancel Campaign', chance: 1, damageMult: 1.5, drainPatience: 8 },
      { name: 'Brand Deal', chance: 1, damageMult: 0, healSelfPct: 0.15, selfStatus: 'pumped' },
    ],
    enrage: { name: 'Ratio\'d', line: 'The comments turn. The ring lights turn red.' },
    line: '2.3 million followers, three assistants, one ring light per assistant.',
  },
  towBoss: {
    id: 'towBoss', name: 'Tow Truck Kingpin', plural: 'Tow Truck Kingpins', icon: '🚛',
    hp: 70, power: 4, defense: 2, speed: 45, xp: 45, tier: 3, boss: true, zoneBoss: true, themes: ['carpark', 'industrial'],
    special: { name: 'Tow Away', chance: 0.45, damageMult: 1.5, status: 'backPain' },
    moves: [
      { name: 'Release Fee', chance: 1, damageMult: 0.5, stealCoinsPct: 6 },
      { name: 'Hazard Lights Sweep', chance: 1, damageMult: 0.6, aoe: true, status: 'heatwave' },
    ],
    enrage: { name: 'Cash Only', line: '"Card machine\'s broken. Card machine is ALWAYS broken."' },
    line: 'He owns the car park, the tow truck and the only cash machine for two kilometres.',
  },

  // tier 4: Metropolis
  unicornCeo: {
    id: 'unicornCeo', name: 'Unicorn Startup CEO', plural: 'Unicorn Startup CEOs', icon: '🦄',
    hp: 60, power: 3, defense: 2, speed: 65, xp: 45, tier: 4, boss: true, zoneBoss: true, themes: ['industrial', 'promo'],
    special: { name: 'Mandatory Offsite', chance: 0.45, damageMult: 0.6, aoe: true, status: 'exhaustion' },
    moves: [
      { name: 'Layoff Email', chance: 1, damageMult: 1.6, status: 'embarrassed' },
      { name: 'Pivot', chance: 1, damageMult: 0, healSelfPct: 0.2, selfStatus: 'pumped' },
    ],
    enrage: { name: 'Series F', line: '"We just raised again. Valuation: vibes."' },
    line: 'Valued at four billion. Revenue: a sticker sheet. Hoodie: cashmere.',
  },
  trafficAi: {
    id: 'trafficAi', name: 'Smart City Traffic AI', plural: 'Smart City Traffic AIs', icon: '🚦',
    hp: 70, power: 3, defense: 3, speed: 55, xp: 45, tier: 4, boss: true, zoneBoss: true, themes: ['roadworks', 'carpark'],
    special: { name: 'All Lights Red', chance: 0.45, damageMult: 0.5, aoe: true, status: 'heatwave' },
    moves: [
      { name: 'Congestion Charge', chance: 1, damageMult: 0.5, stealCoinsPct: 6 },
      { name: 'Reroute Everything', chance: 1, damageMult: 1.4, status: 'backPain' },
    ],
    enrage: { name: 'Gridlock Protocol', line: 'Every light in the district blinks amber. Then red. Forever.' },
    line: 'It optimises traffic. Traffic has never been worse. The dashboard says 98% efficient.',
  },
  ribbonMayor: {
    id: 'ribbonMayor', name: 'Mayor at a Ribbon Cutting', plural: 'Mayors at Ribbon Cuttings', icon: '✂️',
    hp: 65, power: 3, defense: 2, speed: 50, xp: 45, tier: 4, boss: true, zoneBoss: true, themes: ['park', 'queue'],
    special: { name: 'Photo Op', chance: 0.45, damageMult: 0.5, aoe: true, status: 'embarrassed' },
    moves: [
      { name: 'Endless Inauguration Speech', chance: 1, damageMult: 0.2, aoe: true, drainPatience: 12, status: 'exhaustion' },
      { name: 'Giant Ceremonial Scissors', chance: 1, damageMult: 1.5 },
    ],
    enrage: { name: 'Election Year', line: 'A brass band starts playing. The speech has a second part.' },
    line: 'The bench being inaugurated was installed in 2019. The ceremony is today.',
  },
  // ---------- Campaign (data/campaign.ts): unique, only met in their story step ----------
  signGuy: {
    id: 'signGuy', name: 'The Sign Guy', plural: 'Sign Guys', icon: '🪧',
    hp: 34, power: 2, defense: 1, speed: 60, xp: 45, tier: 1, boss: true, story: true,
    special: { name: 'OUT OF ORDER Sticker', chance: 0.4, damageMult: 0.6, status: 'embarrassed' },
    moves: [
      { name: 'Industrial Tape Roll', chance: 1, damageMult: 1.3, status: 'exhaustion' },
      { name: 'Laminate Everything', chance: 1, damageMult: 0, healSelfPct: 0.1, selfStatus: 'dugIn' },
    ],
    enrage: { name: 'Fresh Print Run', line: 'He pulls a second roll of stickers out of his jacket. Still warm.' },
    line: 'Hi-vis vest, ladder, sticker gun. Everything he touches stops working.',
  },
  committeeChair: {
    id: 'committeeChair', name: 'The Street Committee Chair', plural: 'Street Committee Chairs', icon: '🗳️',
    hp: 50, power: 2, defense: 2, speed: 50, xp: 45, tier: 1, boss: true, story: true,
    special: { name: 'Point of Order', chance: 0.45, damageMult: 0.8, status: 'stunned' },
    moves: [
      { name: 'Reading of the Minutes', chance: 1, damageMult: 0.35, aoe: true, drainPatience: 8, status: 'exhaustion' },
      { name: 'Motion to Adjourn You', chance: 1, damageMult: 1.4, status: 'embarrassed' },
      { name: 'Coffee Break (Members Only)', chance: 1, damageMult: 0, healSelfPct: 0.15 },
    ],
    enrage: { name: 'Any Other Business', line: 'The Chair bangs the desk bell. The meeting will now run late.' },
    line: '"This meeting is now in session. You are not on the agenda."',
  },
};

export const REGULAR_ENEMY_IDS = Object.values(ENEMIES)
  .filter((e) => !e.boss)
  .map((e) => e.id);

/** Unique bosses of the last zone wave: never met anywhere else. */
export const ZONE_BOSS_IDS = Object.values(ENEMIES)
  .filter((e) => e.zoneBoss)
  .map((e) => e.id);

function tierOf(id: string) {
  return ENEMY_TIERS.find((t) => t.tier === ENEMIES[id].tier) ?? ENEMY_TIERS[0];
}

/** True when a regular enemy roams at this level. */
export function roamsAt(id: string, level: number): boolean {
  const t = tierOf(id);
  return level >= t.min && level <= t.max;
}

/**
 * The subset of `ids` that roams at `level`. When none does (e.g. a zone theme without that tier),
 * falls back to the ids whose band is closest, so there is always someone to fight.
 */
export function enemiesForLevel(level: number, ids: string[] = REGULAR_ENEMY_IDS): string[] {
  const ok = ids.filter((id) => roamsAt(id, level));
  if (ok.length) return ok;
  const gap = (id: string) => {
    const t = tierOf(id);
    return level < t.min ? t.min - level : level - t.max;
  };
  const best = Math.min(...ids.map(gap));
  return ids.filter((id) => gap(id) === best);
}

/** Per-level scaling applied to an enemy's hp and power. */
export const ENEMY_LEVEL_SCALE = 0.3;
/** Extra scaling per level above 10, to keep up with talents, gear and stat points. */
export const ENEMY_HIGH_SCALE = { hp: 0.06, power: 0.03 };

export function enemyScale(level: number, what: 'hp' | 'power'): number {
  return 1 + ENEMY_LEVEL_SCALE * (level - 1) + ENEMY_HIGH_SCALE[what] * Math.max(0, level - 10) ** 1.5;
}
