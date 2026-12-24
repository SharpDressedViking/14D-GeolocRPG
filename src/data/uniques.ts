import type { Attributes, ClassId } from '../types';

/**
 * Unique companions: campaign bosses the player spared (design doc "Campagna principale", 18/12).
 * Their progression is fixed: stats grow the same way every level and abilities arrive at set levels.
 * The player can't spend their points or pick talents.
 */
export interface UniqueDef {
  id: string;
  name: string;
  icon: string;
  /** Shown where a class name would be. */
  title: string;
  /** Closest class: only used for things every character needs (it never changes their kit). */
  classId: ClassId;
  /** Stats at level 1 (sum 30, like the classes). */
  attrs: Attributes;
  /** Stats gained at every level-up (2 points, like everyone else). */
  growth: Partial<Attributes>;
  /** Abilities and the level they arrive at. */
  abilities: { id: string; level: number }[];
  effect: string;
  style: string;
}

export const UNIQUES: Record<string, UniqueDef> = {
  committeeChair: {
    id: 'committeeChair',
    name: 'The Committee Chair',
    icon: '🗳️',
    title: 'Street Committee Chair',
    classId: 'wizard',
    attrs: { audacity: 4, reflexes: 1, thickSkin: 7, bureaucratese: 10, streetSmarts: 3, smallTalk: 5 },
    growth: { bureaucratese: 1, smallTalk: 1 },
    abilities: [
      { id: 'pointOfOrder', level: 1 },
      { id: 'motionCarried', level: 1 },
      { id: 'readMinutes', level: 10 },
      { id: 'secondCall', level: 18 },
      { id: 'adjourned', level: 26 },
    ],
    effect: 'Quorum: while the whole party is standing, it takes 10% less damage.',
    style: 'Runs the fight like a meeting: stops enemies mid-sentence and keeps the party in order.',
  },
};
