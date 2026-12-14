import type { StatusId } from '../types';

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
  special: {
    name: string;
    chance: number;
    damageMult: number; // 0 = no damage
    status?: StatusId;
    drainPatience?: number;
    stealCoinsPct?: number;
  };
  boss?: boolean;
  line: string; // flavour text when it appears
}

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
    line: 'Silent. Fast. On the pavement.',
  },
  attendant: {
    id: 'attendant',
    name: 'Unlicensed Parking Attendant',
    plural: 'Unlicensed Parking Attendants',
    icon: '🅿️',
    hp: 55,
    power: 3,
    defense: 2,
    speed: 55,
    xp: 45,
    special: { name: 'Coin for the Spot', chance: 0.35, damageMult: 0.6, stealCoinsPct: 5, status: 'heatwave' },
    boss: true,
    line: '"Hey boss, I\'ll keep an eye on it for you..."',
  },
};

export const REGULAR_ENEMY_IDS = Object.values(ENEMIES)
  .filter((e) => !e.boss)
  .map((e) => e.id);

/** Per-level scaling applied to an enemy's hp and power. */
export const ENEMY_LEVEL_SCALE = 0.3;
/** Extra scaling per level above 10, to keep up with talents, gear and stat points. */
export const ENEMY_HIGH_SCALE = { hp: 0.06, power: 0.03 };

export function enemyScale(level: number, what: 'hp' | 'power'): number {
  return 1 + ENEMY_LEVEL_SCALE * (level - 1) + ENEMY_HIGH_SCALE[what] * Math.max(0, level - 10) ** 1.5;
}
