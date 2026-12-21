import type { GameState } from './types';

/**
 * First-play tips: short cards shown once each, when the thing they explain first matters.
 * Seen ids are kept in the save (`s.tips`); Menu → "Show tips again" clears them.
 */
export interface Tip {
  id: string;
  icon: string;
  title: string;
  text: string;
  /** Button that opens the relevant screen, if any. */
  action?: { label: string; open: 'party' };
}

export interface TipContext {
  /** Kinds of places currently in range (place type ids). */
  inRange: string[];
}

export const TIPS: (Tip & { when: (s: GameState, ctx: TipContext) => boolean })[] = [
  {
    id: 'welcome',
    icon: '🗺️',
    title: 'Welcome to the streets',
    text:
      'Walk around for real. Enemies roam the map: walk within 40 m and tap them to fight. ' +
      'Real places become Taverns, shops and Guilds when you stand next to them. ' +
      'Dignity is your health, Caffeine and Patience pay for abilities.',
    when: () => true,
  },
  {
    id: 'stats',
    icon: '✨',
    title: 'Stat points',
    text:
      'Each level gives 2 stat points. Spend them in Party: tap a character. ' +
      'Your class hits hardest with its top stat, but every stat helps: Thick Skin means more Dignity, ' +
      'Commuter Reflexes means acting first and dodging, Small Talk means better prices.',
    action: { label: 'Open Party', open: 'party' },
    when: (s) => s.player.statPoints > 0,
  },
  {
    id: 'talents',
    icon: '🌳',
    title: 'Your first talent point',
    text:
      'Every 3 levels you get a talent point. Talents unlock new abilities and passives. ' +
      'Your own cone and the two next to it cost 1 point, the far ones 2, the opposite one is closed. ' +
      'Each talent needs one from the ring before it.',
    action: { label: 'Open Party', open: 'party' },
    when: (s) => s.player.talentPoints > 0,
  },
  {
    id: 'weapons',
    icon: '⚔️',
    title: 'Weapons and accessories',
    text:
      'Armorers sell gear, with a different stock every day. A weapon\'s letters (A, B, C) say which stats ' +
      'boost its damage: pick one that matches your best stats. Accessories add +2 to a stat and a small perk. ' +
      'Equip them in Party.',
    when: (s, ctx) =>
      ctx.inRange.includes('armorer') || s.player.level >= 3 || s.gear.length > 0,
  },
  {
    id: 'zones',
    icon: '☠️',
    title: 'Hostile Zones',
    text:
      'A few appear every day, hidden until you walk within 200 m. Inside: 3 waves in a row with no rest, ' +
      'the last one is a boss, then a chest. Leaving or losing resets the zone for 30 minutes. ' +
      'Walking away mid-run closes it until tomorrow. Heal up before you go in.',
    when: (s) => s.zones.list.some((z) => z.found),
  },
];

/** The next tip to show now, if any. */
export function nextTip(s: GameState, ctx: TipContext): Tip | null {
  // The guided tutorial (src/guide.ts) explains things itself: tips wait until it ends.
  if (s.tutorial && !s.tutorial.done) return null;
  const seen = new Set(s.tips);
  return TIPS.find((t) => !seen.has(t.id) && t.when(s, ctx)) ?? null;
}

export function markTip(s: GameState, id: string): void {
  if (!s.tips.includes(id)) s.tips.push(id);
}

export function skipAllTips(s: GameState): void {
  s.tips = TIPS.map((t) => t.id);
}

export function resetTips(s: GameState): void {
  s.tips = [];
}
