import { anyHas, hasTalent, createCharacter, defeatLossMult, maxStats, RESOURCES } from './character';
import { newJournal } from './journal';
import { newTutorial } from './guide';
import type { CampaignState, Character, ClassId, GameState } from './types';

export const SAVE_VERSION = 10;
/** Saves older than this are wiped on load (2026-12-14: progress reset after the XP curve change). */
export const MIN_SAVE_VERSION = 2;

export const REGEN_PER_MIN = { dignity: 0.005, caffeine: 0.01, patience: 0.01 };
export const DEFEAT_COIN_LOSS = 0.1;
export const HUMILIATION_MS = 15 * 60 * 1000;
/** Dignity everyone gets back when Humiliation ends by waiting (resting at a tavern ends it sooner). */
export const HUMILIATION_RECOVERY = 0.1;
export const MAX_COMPANIONS = 2;
/** Companions that can wait at the Base, on top of the party (user, 18/12). */
export const COMPANION_DEPOT = 10;

export function newCampaign(): CampaignState {
  return {
    act: 0, step: 0, started: false, progress: 0, visited: [], place: null, zone: null,
    lastDoneDay: null, doneToday: 0, choices: {}, pendingChoice: null, unread: null, replies: {},
  };
}

/** Party size limit: one more with the Bard's Life of the Party. */
export function maxCompanions(s: GameState): number {
  return MAX_COMPANIONS + (hasTalent(s.player, 'lifeOfParty') ? 1 : 0);
}

/** Discounts from party talents: shops (Price Tag Swap) and tavern/companions (Regular Customer). */
export function partyDiscount(s: GameState, what: 'shop' | 'tavern'): number {
  const all = party(s);
  if (what === 'shop') return anyHas(all, 'priceTagSwap') ? 0.1 : 0;
  return anyHas(all, 'regularCustomer') ? 0.15 : 0;
}
export const MAX_ACTIVE_QUESTS = 3;

export function newGame(name: string, classId: ClassId): GameState {
  const now = Date.now();
  return {
    version: SAVE_VERSION,
    createdAt: now,
    player: createCharacter(name, classId),
    companions: [],
    coins: 30,
    inventory: { espresso: 2, croissant: 2 },
    gear: [],
    quests: [],
    cooldowns: {},
    tavernOffers: {},
    humiliatedUntil: null,
    lastRegenAt: now,
    walk: { anchor: null, sinceRoll: 0, total: 0, day: '', today: 0, goalsClaimed: 0 },
    spawns: [],
    lastSpawnAt: 0,
    zones: { day: '', cells: [], list: [] },
    log: [],
    settings: { debug: false, simSpeed: 1, mapStyle: 'night', iconStyle: 'neon', iconBg: true },
    lastPos: null,
    tips: ['welcome'], // the guided tutorial (src/guide.ts) covers it
    journal: newJournal(now),
    base: null,
    reserve: [],
    campaign: newCampaign(),
    tutorial: newTutorial(),
  };
}

export function party(s: GameState): Character[] {
  return [s.player, ...s.companions];
}

export function addLog(s: GameState, msg: string): void {
  s.log.unshift(msg);
  if (s.log.length > 50) s.log.length = 50;
}

export function isHumiliated(s: GameState, now = Date.now()): boolean {
  return s.humiliatedUntil !== null && now < s.humiliatedUntil;
}

export function onCooldown(s: GameState, key: string, now = Date.now()): number {
  const until = s.cooldowns[key];
  return until && until > now ? until - now : 0;
}

export function setCooldown(s: GameState, key: string, ms: number, now = Date.now()): void {
  s.cooldowns[key] = now + ms;
}

/**
 * Applies real-time regeneration and ends humiliation when its timer has run out.
 * Safe to call often; it only uses the time elapsed since the last call.
 */
export function tick(s: GameState, now = Date.now()): void {
  if (s.humiliatedUntil !== null) {
    if (now < s.humiliatedUntil) {
      s.lastRegenAt = now;
      return;
    }
    // Humiliation over: everyone back at 10% Dignity.
    for (const c of party(s)) c.cur.dignity = Math.max(c.cur.dignity, Math.round(maxStats(c).dignity * HUMILIATION_RECOVERY));
    s.humiliatedUntil = null;
    addLog(s, 'You have recovered your Dignity. Mostly.');
  }
  const minutes = (now - s.lastRegenAt) / 60000;
  if (minutes <= 0) return;
  for (const c of party(s)) {
    const m = maxStats(c);
    for (const r of RESOURCES) c.cur[r] = Math.min(m[r], c.cur[r] + m[r] * REGEN_PER_MIN[r] * minutes);
  }
  s.lastRegenAt = now;
}

export function applyDefeat(s: GameState, now = Date.now()): number {
  const lost = Math.floor(s.coins * DEFEAT_COIN_LOSS * defeatLossMult(s.player));
  s.coins -= lost;
  s.humiliatedUntil = now + HUMILIATION_MS;
  for (const c of party(s)) c.cur.dignity = 0;
  addLog(s, `Defeated! You lost ${lost} coins and are Humiliated.`);
  return lost;
}
