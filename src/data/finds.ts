import type { ResourceId } from '../types';

/** Small things found along the way while walking. Kept modest on purpose. */
export interface FindDef {
  text: string;
  weight: number;
  coins?: [number, number];
  item?: string;
  effects?: Partial<Record<ResourceId, number>>;
}

export const FINDS: FindDef[] = [
  { text: 'A coin under a bench. Finders keepers.', weight: 4, coins: [2, 4] },
  { text: 'Loose change in a broken parking meter.', weight: 3, coins: [3, 6] },
  { text: 'A shopping-cart token. Technically currency.', weight: 2, coins: [1, 2] },
  { text: 'A free sample stand. You take an espresso "for later".', weight: 2, item: 'espresso' },
  { text: 'A croissant, still wrapped, on a café table outside. Nobody saw.', weight: 1, item: 'croissant' },
  { text: 'A tea bag in your coat pocket. From 2019.', weight: 1, item: 'chamomile' },
  { text: 'A sunny bench. You sit for exactly one minute.', weight: 2, effects: { patience: 8 } },
  { text: 'A stranger compliments your shoes.', weight: 2, effects: { dignity: 6 } },
  { text: 'The smell of a roastery. Passive caffeine intake.', weight: 2, effects: { caffeine: 6 } },
];

/** Daily distance goals. Reset at local midnight. */
export const DAILY_GOALS: { metres: number; coins: number; xp: number; item?: string }[] = [
  { metres: 1000, coins: 10, xp: 10 },
  { metres: 3000, coins: 20, xp: 25, item: 'espresso' },
];
