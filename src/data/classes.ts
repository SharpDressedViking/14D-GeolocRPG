import type { AttrId, Attributes, ClassId } from '../types';

export interface ClassDef {
  id: ClassId;
  name: string;
  icon: string;
  /** Starting stats: every class gets 10, 7, 5, 4, 3, 1 in a different order. */
  attrs: Attributes;
  role: string; // a few words: what the class is for in a party
  style: string; // one line, used in lists
  playstyle: string; // a short paragraph for the class card
  strengths: string;
  weaknesses: string;
  abilities: [string, string, string]; // unlocked at levels 1 / 3 / 5
}

export const ABILITY_UNLOCK_LEVELS = [1, 3, 5];
export const MAX_LEVEL = 10;
/** Stat points earned at every level-up. */
export const STAT_POINTS_PER_LEVEL = 2;
/** Max resources: flat base + per stat point (see STAT) + per level after the first. */
export const RESOURCE_BASE = { dignity: 70, caffeine: 40, patience: 40 };
export const RESOURCE_PER_LEVEL = { dignity: 10, caffeine: 5, patience: 5 };

const a = (audacity: number, reflexes: number, thickSkin: number, bureaucratese: number, streetSmarts: number, smallTalk: number): Attributes =>
  ({ audacity, reflexes, thickSkin, bureaucratese, streetSmarts, smallTalk });

/** In hexagon order, clockwise. Opposites: Barbarian-Bard, Rogue-Wizard, Cleric-Warrior. */
export const CLASSES: Record<ClassId, ClassDef> = {
  barbarian: {
    id: 'barbarian',
    name: 'Traffic Barbarian',
    icon: '🚗',
    attrs: a(10, 5, 7, 4, 3, 1),
    role: 'Bruiser and tank',
    style: 'Direct physical damage, very tough.',
    playstyle: 'Leans on the horn and walks through problems. Hits hardest with plain attacks and Caffeine-fuelled abilities, and can park in front of the party to soak up hits.',
    strengths: 'Big physical damage, lots of Caffeine, solid Dignity.',
    weaknesses: 'Short on Patience, cannot heal, no charm whatsoever.',
    abilities: ['hornBlast', 'doubleParking', 'roadRage'],
  },
  rogue: {
    id: 'rogue',
    name: 'Self-Checkout Rogue',
    icon: '🛒',
    attrs: a(7, 10, 4, 1, 5, 3),
    role: 'Fast striker and thief',
    style: 'Acts first, steals coins, lands critical hits.',
    playstyle: 'Usually moves before everyone else. Pockets coins mid-fight, cuts the queue to act twice and rams enemies with a shopping cart for big critical hits.',
    strengths: 'Speed, dodging, extra coins, reliable damage.',
    weaknesses: 'Fragile, and abilities cost more (no Bureaucratese at all).',
    abilities: ['unexpectedItem', 'skipQueue', 'cartRam'],
  },
  cleric: {
    id: 'cleric',
    name: 'Ibuprofen Cleric',
    icon: '💊',
    attrs: a(4, 7, 1, 3, 10, 5),
    role: 'Healer',
    style: 'Heals and cures status effects.',
    playstyle: 'Keeps the party standing. Strong heals that grow with Street Smarts, cures ailments and shrugs off statuses. Weak in a straight fight, great with companions.',
    strengths: 'Best heals, big Patience pool, resists statuses.',
    weaknesses: 'The lowest Dignity of all: stay out of trouble.',
    abilities: ['takeTwo', 'stretching', 'groupPharmacy'],
  },
  bard: {
    id: 'bard',
    name: 'Aperitivo Bard',
    icon: '🍹',
    attrs: a(1, 4, 3, 5, 7, 10),
    role: 'Support and crowd control',
    style: 'Debuffs, distractions and party buffs.',
    playstyle: 'Talks enemies into losing their turn, hypes the party for more damage and finishes off targets with emotional damage. Also gets the best prices in town.',
    strengths: 'Stuns, party buffs, cheap shopping and companions.',
    weaknesses: 'Hopeless with fists, low Caffeine.',
    abilities: ['smallTalk', 'groupSelfie', 'leftOnRead'],
  },
  wizard: {
    id: 'wizard',
    name: 'Excel Wizard',
    icon: '📊',
    attrs: a(3, 1, 5, 10, 4, 7),
    role: 'Mental damage caster',
    style: 'Technical, passive-aggressive damage.',
    playstyle: 'Casts spreadsheet magic: damage that ignores defence, emails that leave enemies Embarrassed and a Reply All that hits everyone. Abilities are cheap, but Caffeine runs out.',
    strengths: 'Highest ability damage, hits all enemies, cheap abilities.',
    weaknesses: 'Slowest of all, small Caffeine pool.',
    abilities: ['vlookup', 'perMyLastEmail', 'replyAll'],
  },
  warrior: {
    id: 'warrior',
    name: 'Keyboard Warrior',
    icon: '⌨️',
    attrs: a(5, 3, 10, 7, 1, 4),
    role: 'Tank with mental damage',
    style: 'Draws attacks and argues enemies down.',
    playstyle: 'Never wrong, never tired of arguing. Forces enemies to attack them, takes it on very thick skin and builds a Wall of Text that hurts more each time.',
    strengths: 'Most Dignity, takes less damage, steady mental damage.',
    weaknesses: 'Tiny Patience pool, easily rattled by statuses.',
    abilities: ['wellActually', 'source', 'wallOfText'],
  },
};

export const CLASS_IDS = Object.keys(CLASSES) as ClassId[];

export type AbilityTarget = 'enemy' | 'allEnemies' | 'ally' | 'allAllies' | 'self';

export interface AbilityDef {
  id: string;
  name: string;
  cost: { caffeine?: number; patience?: number; dignityPct?: number };
  target: AbilityTarget;
  /** Stat that scales the ability's damage or healing. */
  scale?: AttrId;
  desc: string;
}

export const ABILITIES: Record<string, AbilityDef> = {
  smallTalk: {
    id: 'smallTalk',
    name: 'Pointless Small Talk',
    cost: { patience: 8 },
    target: 'enemy',
    scale: 'smallTalk',
    desc: '50% chance the enemy loses its next turn.',
  },
  groupSelfie: {
    id: 'groupSelfie',
    name: 'Group Selfie',
    cost: { patience: 12 },
    target: 'allAllies',
    desc: 'Party deals +20% damage for 3 turns.',
  },
  leftOnRead: {
    id: 'leftOnRead',
    name: 'Left on Read',
    cost: { patience: 15 },
    target: 'enemy',
    scale: 'smallTalk',
    desc: 'Heavy emotional damage to one enemy.',
  },
  vlookup: {
    id: 'vlookup',
    name: 'VLOOKUP Bolt',
    cost: { caffeine: 8 },
    target: 'enemy',
    scale: 'bureaucratese',
    desc: 'Damage that ignores defense.',
  },
  perMyLastEmail: {
    id: 'perMyLastEmail',
    name: 'Per My Last Email',
    cost: { caffeine: 12 },
    target: 'enemy',
    scale: 'bureaucratese',
    desc: 'Damage + Embarrassed.',
  },
  replyAll: {
    id: 'replyAll',
    name: 'Reply All',
    cost: { caffeine: 18 },
    target: 'allEnemies',
    scale: 'bureaucratese',
    desc: 'Damage to every enemy.',
  },
  hornBlast: {
    id: 'hornBlast',
    name: 'Horn Blast',
    cost: { caffeine: 6 },
    target: 'enemy',
    scale: 'audacity',
    desc: 'Damage, 30% chance of Exhaustion.',
  },
  doubleParking: {
    id: 'doubleParking',
    name: 'Double Parking',
    cost: { caffeine: 10 },
    target: 'self',
    desc: 'Draws enemy attacks, takes 40% less damage for 3 turns.',
  },
  roadRage: {
    id: 'roadRage',
    name: 'Road Rage',
    cost: { caffeine: 15, dignityPct: 10 },
    target: 'enemy',
    scale: 'audacity',
    desc: 'Huge damage. Costs some Dignity.',
  },
  takeTwo: {
    id: 'takeTwo',
    name: 'Take Two',
    cost: { patience: 8 },
    target: 'ally',
    scale: 'streetSmarts',
    desc: 'Heals one ally.',
  },
  stretching: {
    id: 'stretching',
    name: 'Have You Tried Stretching?',
    cost: { patience: 10 },
    target: 'ally',
    desc: 'Removes status effects from one ally.',
  },
  groupPharmacy: {
    id: 'groupPharmacy',
    name: 'Group Pharmacy Run',
    cost: { patience: 18 },
    target: 'allAllies',
    scale: 'streetSmarts',
    desc: 'Heals the whole party.',
  },
  unexpectedItem: {
    id: 'unexpectedItem',
    name: 'Unexpected Item in Bagging Area',
    cost: { caffeine: 6 },
    target: 'enemy',
    scale: 'audacity',
    desc: 'Light damage and steals a few coins (sometimes an item).',
  },
  skipQueue: {
    id: 'skipQueue',
    name: 'Skip the Queue',
    cost: { caffeine: 10 },
    target: 'enemy',
    scale: 'audacity',
    desc: 'Quick hit, then act again right away.',
  },
  cartRam: {
    id: 'cartRam',
    name: 'Shopping Cart Ram',
    cost: { caffeine: 14 },
    target: 'enemy',
    scale: 'reflexes',
    desc: 'Heavy hit based on Commuter Reflexes, high critical chance.',
  },
  wellActually: {
    id: 'wellActually',
    name: 'Well, Actually',
    cost: { caffeine: 6 },
    target: 'enemy',
    scale: 'thickSkin',
    desc: 'Mental damage based on Thick Skin; enemies must attack you next round.',
  },
  source: {
    id: 'source',
    name: 'Source?',
    cost: { patience: 8 },
    target: 'enemy',
    scale: 'bureaucratese',
    desc: 'Small mental damage + Embarrassed (takes +25% damage).',
  },
  wallOfText: {
    id: 'wallOfText',
    name: 'Wall of Text',
    cost: { caffeine: 12 },
    target: 'enemy',
    scale: 'bureaucratese',
    desc: 'Mental damage that grows every time you repeat it in a fight.',
  },
};

