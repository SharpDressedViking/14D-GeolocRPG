import type { Attributes, ClassId } from '../types';

export interface ClassDef {
  id: ClassId;
  name: string;
  icon: string;
  /** Starting stats: every class gets 10, 7, 5, 4, 3, 1 in a different order. */
  attrs: Attributes;
  role: string; // a few words: what the class is for in a party
  style: string; // one line, used in lists
  playstyle: string; // a short paragraph for the class card
  effect: string; // class passive effect (DES-80)
  strengths: string;
  weaknesses: string;
}

export const CLASS_EFFECTS = {
  barbarianMaxBonus: 0.4,
  barbarianPerMissing: 0.5,
  rogueKoHealPct: 0.04,
  clericMaxHealBonus: 0.25,
  bardTurnHealPct: 0.02,
  wizardSpreadChance: 0.33,
  warriorPerHit: 0.11,
  warriorMaxBonus: 0.5,
} as const;

export const MAX_LEVEL = 33;
/** One talent point every this many levels (3, 6, ... 33 = 11 points); the own root is free at level 1. */
export const TALENT_EVERY = 3;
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
    effect: 'The more Dignity they lose, the harder they hit: up to +40% damage.',
    strengths: 'Big physical damage, lots of Caffeine, solid Dignity.',
    weaknesses: 'Short on Patience, cannot heal, no charm whatsoever.',
  },
  rogue: {
    id: 'rogue',
    name: 'Self-Checkout Rogue',
    icon: '🥷',
    attrs: a(7, 10, 4, 1, 5, 3),
    role: 'Fast striker and thief',
    style: 'Acts first, steals coins, lands critical hits.',
    playstyle: 'Usually moves before everyone else. Pockets coins mid-fight, cuts the queue to act twice and rams enemies with a shopping cart for big critical hits.',
    effect: 'Every enemy they knock out gives the whole party 4% Dignity back.',
    strengths: 'Speed, dodging, extra coins, reliable damage.',
    weaknesses: 'Fragile, and abilities cost more (no Bureaucratese at all).',
  },
  cleric: {
    id: 'cleric',
    name: 'Ibuprofen Cleric',
    icon: '💊',
    attrs: a(4, 7, 1, 3, 10, 5),
    role: 'Healer',
    style: 'Heals and cures status effects.',
    playstyle: 'Keeps the party standing. Strong heals that grow with Street Smarts, cures ailments and shrugs off statuses. Weak in a straight fight, great with companions.',
    effect: 'Their heals are up to 25% stronger, the worse the patient is.',
    strengths: 'Best heals, big Patience pool, resists statuses.',
    weaknesses: 'The lowest Dignity of all: stay out of trouble.',
  },
  bard: {
    id: 'bard',
    name: 'Aperitivo Bard',
    icon: '🍹',
    attrs: a(1, 4, 3, 5, 7, 10),
    role: 'Support and crowd control',
    style: 'Debuffs, distractions and party buffs.',
    playstyle: 'Talks enemies into losing their turn, hypes the party for more damage and finishes off targets with emotional damage. Also gets the best prices in town.',
    effect: 'At the start of their turn the whole party recovers 2% Dignity.',
    strengths: 'Stuns, party buffs, cheap shopping and companions.',
    weaknesses: 'Hopeless with fists, little Caffeine for the loud tricks.',
  },
  wizard: {
    id: 'wizard',
    name: 'Excel Wizard',
    icon: '📊',
    attrs: a(3, 1, 5, 10, 4, 7),
    role: 'Mental damage caster',
    style: 'Technical, passive-aggressive damage.',
    playstyle: 'Casts spreadsheet magic: damage that ignores defence, emails that leave enemies Embarrassed and a Reply All that hits everyone. Abilities run on Patience and are cheap, but even Patience runs out.',
    effect: 'Always acts first. Their debuffs have a 33% chance to spread to each other enemy.',
    strengths: 'Highest ability damage, hits all enemies, cheap abilities.',
    weaknesses: 'Slowest of all, frail.',
  },
  warrior: {
    id: 'warrior',
    name: 'Keyboard Warrior',
    icon: '⌨️',
    attrs: a(5, 3, 10, 7, 1, 4),
    role: 'Tank with mental damage',
    style: 'Draws attacks and argues enemies down.',
    playstyle: 'Never wrong, never tired of arguing. Forces enemies to attack them, takes it on very thick skin and builds a Wall of Text that hurts more each time.',
    effect: 'Every hit taken adds 11% damage to their next attack, up to +50%.',
    strengths: 'Most Dignity, takes less damage, steady mental damage.',
    weaknesses: 'Tiny Patience pool, easily rattled by statuses.',
  },
};

export const CLASS_IDS = Object.keys(CLASSES) as ClassId[];

export { ABILITIES, type AbilityDef, type AbilityTarget } from './talents';
