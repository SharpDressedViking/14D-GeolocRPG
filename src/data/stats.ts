import type { AttrId } from '../types';

/**
 * The 6 stats. Every number the game uses lives here so the class cards can explain them.
 * Most effects are relative to 5, the average starting value: a 10 is +5 points of bonus,
 * a 1 is -4 points of malus.
 */
export const STAT_PIVOT = 5;

export const STAT = {
  /** Damage/heal % per point of the stat an ability scales with. */
  scalePct: 0.025,
  /** Audacity: max Caffeine per point. */
  caffeinePer: 4,
  /** Commuter Reflexes: base initiative, initiative per point, dodge % per point, flee % per point. */
  initBase: 30,
  initPer: 4,
  dodgePer: 0.01,
  fleePer: 0.015,
  /** Thick Skin: damage taken -% per point, max Dignity per point, defeat coin loss -% per point. */
  armorPct: 0.015,
  dignityPer: 5,
  defeatLossPct: 0.04,
  /** Bureaucratese: ability cost -% per point, max cost cut, quest coins % per point. */
  costPct: 0.025,
  maxCostCut: 0.5,
  questPct: 0.03,
  /** Street Smarts: status resist % per point, crit % per point, max Patience per point. */
  resistPer: 0.02,
  critPer: 0.01,
  patiencePer: 4,
  /** Small Talk: buff/debuff success % per point, max bonus, shop & recruit discount % per point. */
  socialPer: 0.03,
  maxSocial: 0.6,
  discountPer: 0.015,
  maxDiscount: 0.3,
};

const pct = (v: number): number => +(v * 100).toFixed(2);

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
    effects: [`+${pct(STAT.scalePct)}% damage of attacks and Audacity abilities per point`, `+${STAT.caffeinePer} max Caffeine per point`, 'Weapons scaling with Audacity hit harder'],
  },
  reflexes: {
    id: 'reflexes',
    name: 'Commuter Reflexes',
    short: 'REF',
    icon: '🏃',
    dnd: 'DEX',
    blurb: 'Grabbing the last seat before the doors close.',
    effects: ['Acts sooner and more often in combat', `+${pct(STAT.dodgePer)}% chance to dodge attacks per point`, 'Better odds when fleeing'],
  },
  thickSkin: {
    id: 'thickSkin',
    name: 'Thick Skin',
    short: 'SKN',
    icon: '🦏',
    dnd: 'CON',
    blurb: 'Comments slide off. Elbows too.',
    effects: [`+${STAT.dignityPer} max Dignity per point`, `-${pct(STAT.armorPct)}% damage taken per point`, 'Lose fewer coins when defeated'],
  },
  bureaucratese: {
    id: 'bureaucratese',
    name: 'Bureaucratese',
    short: 'BUR',
    icon: '📎',
    dnd: 'INT',
    blurb: 'Fluent in forms, footnotes and "as per policy".',
    effects: [`+${pct(STAT.scalePct)}% damage of Bureaucratese abilities per point`, `Abilities cost ${pct(STAT.costPct)}% less per point`, 'More coins from quests'],
  },
  streetSmarts: {
    id: 'streetSmarts',
    name: 'Street Smarts',
    short: 'STS',
    icon: '🧭',
    dnd: 'WIS',
    blurb: 'Knows which pharmacy is open on Sunday.',
    effects: [`+${STAT.patiencePer} max Patience per point`, `+${pct(STAT.scalePct)}% heals, +${pct(STAT.resistPer)}% status resistance per point`, `+${pct(STAT.critPer)}% critical hits per point`],
  },
  smallTalk: {
    id: 'smallTalk',
    name: 'Small Talk',
    short: 'TLK',
    icon: '🗨️',
    dnd: 'CHA',
    blurb: 'Can discuss the weather for forty minutes.',
    effects: [`+${pct(STAT.socialPer)}% success for distractions and debuffs per point`, `-${pct(STAT.discountPer)}% shop and companion prices per point`],
  },
};

/** Order around the hexagon / on the cards. */
export const STAT_IDS: AttrId[] = ['audacity', 'reflexes', 'thickSkin', 'bureaucratese', 'streetSmarts', 'smallTalk'];

