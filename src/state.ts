import { anyHas, autoSpend, clampToMax, hasTalent, createCharacter, defeatLossMult, ensureProgress, maxStats, RESOURCES } from './character';
import { migrateJournal, newJournal } from './journal';
import { newTutorial } from './guide';
import { migrateGear } from './gear';
import type { CampaignState, Character, ClassId, GameState } from './types';

export const SAVE_VERSION = 10;
/** Saves older than this are wiped on load (2026-12-14: progress reset after the XP curve change). */
export const MIN_SAVE_VERSION = 2;
const SAVE_KEY = 'urbanrpg.save';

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

// ---------- persistence ----------

export function serialize(s: GameState): string {
  return JSON.stringify(s);
}

export function deserialize(text: string): GameState {
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || !data.player) throw new Error('Not a valid save.');
  return migrate(data);
}

function migrate(data: any): GameState {
  const v = data.version ?? 0;
  if (v > SAVE_VERSION) throw new Error(`Save is from a newer version (${v}).`);
  if (v < MIN_SAVE_VERSION) throw new OutdatedSaveError();
  // v7: equipment pieces with rarity. Old item ids become Standard pieces (equipped and in the bag).
  migrateGear(data);
  // v3: 6 stats; v4: talents. Older characters get their class start, own root talent and unspent points;
  // companions from those saves spend theirs. Since v5 the player spends companions' points too.
  ensureProgress(data.player);
  for (const c of data.companions ?? []) {
    const old = !c.attrs || !c.talents;
    ensureProgress(c);
    if (old) autoSpend(c);
  }
  for (const o of Object.values(data.tavernOffers ?? {}) as any[]) for (const c of o.companions ?? []) { ensureProgress(c); autoSpend(c); }
  const base = newGame(data.player.name ?? 'Hero', data.player.classId ?? 'bard');
  const s: GameState = { ...base, ...data, version: SAVE_VERSION };
  s.settings = { ...base.settings, ...(data.settings ?? {}) };
  // v10: Night is the default map style; saves still on the old default (Parchment) switch once.
  if (v < 10 && s.settings.mapStyle === 'parchment') s.settings.mapStyle = 'night';
  s.walk = { ...base.walk, ...(data.walk ?? {}) };
  // v9: campaign and companions waiting at the Base.
  s.campaign = { ...newCampaign(), ...(data.campaign ?? {}) };
  s.reserve = Array.isArray(data.reserve) ? data.reserve : [];
  // Saves from before the guided tutorial skip it.
  s.tutorial = data.tutorial ? { ...newTutorial(), ...data.tutorial } : newTutorial(true);
  for (const c of s.reserve) ensureProgress(c);
  // v6: journal. Older saves keep their lifetime distance, the other counts start now.
  s.journal = migrateJournal(data.journal, s.walk.total);
  // Saves from before the tips: skip the welcome, the rest still shows when it first matters.
  if (!Array.isArray(data.tips)) s.tips = ['welcome'];
  for (const c of party(s)) clampToMax(c);
  return s;
}

/**
 * Set once the save has been wiped or replaced and the page is about to reload: the running
 * game must not write its old state back (the reload fires visibilitychange → flush).
 */
let saveLocked = false;

export function save(s: GameState): void {
  if (saveLocked) return;
  try {
    localStorage.setItem(SAVE_KEY, serialize(s));
  } catch (e) {
    console.warn('Save failed', e);
  }
}

export class OutdatedSaveError extends Error {
  constructor() {
    super('This save is from before the progress reset. Start a new character.');
  }
}

export function load(): GameState | null {
  const text = localStorage.getItem(SAVE_KEY);
  if (!text) return null;
  try {
    return deserialize(text);
  } catch (e) {
    if (e instanceof OutdatedSaveError) {
      // Keep a copy just in case, then start fresh.
      localStorage.setItem(`${SAVE_KEY}.old`, text);
      localStorage.removeItem(SAVE_KEY);
      return null;
    }
    console.warn('Load failed', e);
    return null;
  }
}

export function wipeSave(): void {
  saveLocked = true;
  localStorage.removeItem(SAVE_KEY);
}

/** Overwrite the save with another game (import) and stop the running one from saving over it. */
export function replaceSave(s: GameState): void {
  saveLocked = false;
  save(s);
  saveLocked = true;
}
