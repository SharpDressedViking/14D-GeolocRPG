import type { ClassId, Stats } from '../types';

export interface ClassDef {
  id: ClassId;
  name: string;
  icon: string;
  base: Stats;
  style: string;
  abilities: [string, string, string]; // unlocked at levels 1 / 3 / 5
}

export const ABILITY_UNLOCK_LEVELS = [1, 3, 5];
export const MAX_LEVEL = 10;
export const LEVEL_GROWTH = 0.08;

export const CLASSES: Record<ClassId, ClassDef> = {
  bard: {
    id: 'bard',
    name: 'Aperitivo Bard',
    icon: '🍹',
    base: { dignity: 80, caffeine: 50, patience: 90 },
    style: 'Debuffs, distractions and party buffs.',
    abilities: ['smallTalk', 'groupSelfie', 'leftOnRead'],
  },
  wizard: {
    id: 'wizard',
    name: 'Excel Wizard',
    icon: '📊',
    base: { dignity: 70, caffeine: 90, patience: 60 },
    style: 'Technical, passive-aggressive damage.',
    abilities: ['vlookup', 'passiveAggressive', 'replyAll'],
  },
  barbarian: {
    id: 'barbarian',
    name: 'Traffic Barbarian',
    icon: '🚗',
    base: { dignity: 120, caffeine: 60, patience: 40 },
    style: 'Direct physical damage, very tough.',
    abilities: ['hornBlast', 'doubleParking', 'roadRage'],
  },
  cleric: {
    id: 'cleric',
    name: 'Ibuprofen Cleric',
    icon: '💊',
    base: { dignity: 90, caffeine: 70, patience: 70 },
    style: 'Heals and cures status effects.',
    abilities: ['takeTwo', 'stretching', 'groupPharmacy'],
  },
};

export const CLASS_IDS = Object.keys(CLASSES) as ClassId[];

export type AbilityTarget = 'enemy' | 'allEnemies' | 'ally' | 'allAllies' | 'self';

export interface AbilityDef {
  id: string;
  name: string;
  cost: { caffeine?: number; patience?: number; dignityPct?: number };
  target: AbilityTarget;
  desc: string;
}

export const ABILITIES: Record<string, AbilityDef> = {
  smallTalk: {
    id: 'smallTalk',
    name: 'Pointless Small Talk',
    cost: { patience: 8 },
    target: 'enemy',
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
    desc: 'Heavy emotional damage to one enemy.',
  },
  vlookup: {
    id: 'vlookup',
    name: 'VLOOKUP Bolt',
    cost: { caffeine: 8 },
    target: 'enemy',
    desc: 'Damage that ignores defense.',
  },
  passiveAggressive: {
    id: 'passiveAggressive',
    name: 'Passive-Aggressive Explanation',
    cost: { caffeine: 12 },
    target: 'enemy',
    desc: 'Damage + Embarrassed.',
  },
  replyAll: {
    id: 'replyAll',
    name: 'Reply All',
    cost: { caffeine: 18 },
    target: 'allEnemies',
    desc: 'Damage to every enemy.',
  },
  hornBlast: {
    id: 'hornBlast',
    name: 'Horn Blast',
    cost: { caffeine: 6 },
    target: 'enemy',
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
    desc: 'Huge damage. Costs some Dignity.',
  },
  takeTwo: {
    id: 'takeTwo',
    name: 'Take Two',
    cost: { patience: 8 },
    target: 'ally',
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
    desc: 'Heals the whole party.',
  },
};
