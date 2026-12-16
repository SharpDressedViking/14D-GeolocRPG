import type { AttrId } from '../types';

/**
 * The 6 stats. Every number the game uses lives here so the class cards can explain them.
 * Most effects are relative to 5, the average starting value: a 10 is +5 points of bonus,
 * a 1 is -4 points of malus.
 */
export const STAT_PIVOT = 5;

export const STAT = {
  /** Damage/heal % per point of the stat an ability scales with. */
  scalePct: 0.01,
  /** Audacity: max Caffeine per point. */
  caffeinePer: 4,
  /** Commuter Reflexes: initiative per point, dodge % per point, flee % per point. */
  initPer: 5,
  dodgePer: 0.01,
  fleePer: 0.015,
  /** Thick Skin: damage taken -% per point, max Dignity per point, defeat coin loss -% per point. */
  armorPct: 0.015,
  dignityPer: 5,
  defeatLossPct: 0.04,
  /** Bureaucratese: ability cost -% per point, quest coins % per point. */
  costPct: 0.015,
  questPct: 0.02,
  /** Street Smarts: status resist % per point, crit % per point, max Patience per point. */
  resistPer: 0.02,
  critPer: 0.01,
  patiencePer: 4,
  /** Small Talk: buff/debuff success % per point, shop & recruit discount % per point. */
  socialPer: 0.02,
  discountPer: 0.01,
  maxDiscount: 0.3,
};

export interface StatDef {
  id: AttrId;
  name: string;
  short: string; // 3-letter label for tight spaces
  icon: string;
  dnd: string;
  blurb: string; // one line of flavour
  effects: string[]; // what it actually does, shown on cards
}

export const STATS: Record<AttrId, StatDef> = {
  audacity: {
    id: 'audacity',
    name: 'Audacity',
    short: 'AUD',
    icon: '💪',
    dnd: 'STR',
    blurb: 'Pushing in, honking first, never apologising.',
    effects: ['+1% damage of attacks and Audacity abilities per point', `+${STAT.caffeinePer} max Caffeine per point`, 'Weapons scaling with Audacity hit harder'],
  },
  reflexes: {
    id: 'reflexes',
    name: 'Commuter Reflexes',
    short: 'REF',
    icon: '🏃',
    dnd: 'DEX',
    blurb: 'Grabbing the last seat before the doors close.',
    effects: ['Acts sooner and more often in combat', '+1% chance to dodge attacks per point', 'Better odds when fleeing'],
  },
  thickSkin: {
    id: 'thickSkin',
    name: 'Thick Skin',
    short: 'SKN',
    icon: '🦏',
    dnd: 'CON',
    blurb: 'Comments slide off. Elbows too.',
    effects: [`+${STAT.dignityPer} max Dignity per point`, '-1.5% damage taken per point', 'Lose fewer coins when defeated'],
  },
  bureaucratese: {
    id: 'bureaucratese',
    name: 'Bureaucratese',
    short: 'BUR',
    icon: '📎',
    dnd: 'INT',
    blurb: 'Fluent in forms, footnotes and "as per policy".',
    effects: ['+1% damage of Bureaucratese abilities per point', 'Abilities cost 1.5% less per point', 'More coins from quests'],
  },
  streetSmarts: {
    id: 'streetSmarts',
    name: 'Street Smarts',
    short: 'STS',
    icon: '🧭',
    dnd: 'WIS',
    blurb: 'Knows which pharmacy is open on Sunday.',
    effects: [`+${STAT.patiencePer} max Patience per point`, '+1% heals, +2% status resistance per point', '+1% critical hits per point'],
  },
  smallTalk: {
    id: 'smallTalk',
    name: 'Small Talk',
    short: 'TLK',
    icon: '💬',
    dnd: 'CHA',
    blurb: 'Can discuss the weather for forty minutes.',
    effects: ['+2% success for distractions and debuffs per point', '-1% shop and companion prices per point'],
  },
};

/** Order around the hexagon / on the cards. */
export const STAT_IDS: AttrId[] = ['audacity', 'reflexes', 'thickSkin', 'bureaucratese', 'streetSmarts', 'smallTalk'];

