import { anyHas, hasTalent, createCharacter, defeatLossMult, maxStats, RESOURCES } from './character';
import { grantGear } from './gear';
import { newJournal } from './journal';
import { newTutorial } from './guide';
import type { CampaignState, Character, ClassId, GameState, Gear } from './types';
import { uid } from './util';

export const SAVE_VERSION = 11;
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
    savedAt: now,
    battle: null,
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

/** Debug helper: clears cooldowns, tavern offers, and Base move lock. */
export function clearCooldownsAndOffers(s: GameState): void {
  s.cooldowns = {};
  s.tavernOffers = {};
  if (s.base) s.base.movedAt = null;
}

/** Debug helper: adds coins to the player's purse. */
export function addCoins(s: GameState, amount: number): void {
  s.coins += amount;
}

/** Debug helper: ends active Humiliation immediately. */
export function endHumiliation(s: GameState, now = Date.now()): void {
  if (s.humiliatedUntil) s.humiliatedUntil = now;
}

function regenFor(s: GameState, minutes: number): void {
  if (minutes <= 0) return;
  for (const c of party(s)) {
    const m = maxStats(c);
    for (const r of RESOURCES) c.cur[r] = Math.min(m[r], c.cur[r] + m[r] * REGEN_PER_MIN[r] * minutes);
  }
}

/**
 * Applies real-time regeneration and ends humiliation when its timer has run out (DES-37).
 * When `blocked` is true (active battle without outcome or running zone), advances `lastRegenAt`
 * without changing resources. Safe to call often; uses only the time elapsed since `lastRegenAt`.
 */
export function tick(s: GameState, now = Date.now(), blocked = false): void {
  if (blocked) {
    s.lastRegenAt = now;
    return;
  }
  if (now <= s.lastRegenAt) {
    if (s.humiliatedUntil !== null && now >= s.humiliatedUntil) {
      for (const c of party(s)) {
        c.cur.dignity = Math.max(c.cur.dignity, Math.round(maxStats(c).dignity * HUMILIATION_RECOVERY));
      }
      s.humiliatedUntil = null;
      addLog(s, 'You have recovered your Dignity. Mostly.');
    }
    s.lastRegenAt = now;
    return;
  }
  if (s.humiliatedUntil !== null && now >= s.humiliatedUntil) {
    const split = Math.max(s.lastRegenAt, Math.min(s.humiliatedUntil, now));
    regenFor(s, (split - s.lastRegenAt) / 60000);
    for (const c of party(s)) {
      c.cur.dignity = Math.max(c.cur.dignity, Math.round(maxStats(c).dignity * HUMILIATION_RECOVERY));
    }
    s.humiliatedUntil = null;
    addLog(s, 'You have recovered your Dignity. Mostly.');
    regenFor(s, (now - split) / 60000);
    s.lastRegenAt = now;
    return;
  }
  regenFor(s, (now - s.lastRegenAt) / 60000);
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

const HOUR_MS = 60 * 60 * 1000;
const MIN_MS = 60 * 1000;

/**
 * Clamp saved timestamps that lie in the future back into their maximum valid window (DES-49, INV-20).
 * Called on game start, on returning to foreground, and when a tick sees `now` < previous `now`.
 */
export function fixClock(s: GameState, now = Date.now()): void {
  if (s.lastRegenAt > now) s.lastRegenAt = now;
  if (s.lastSpawnAt > now) s.lastSpawnAt = now;
  if (s.walk.lastFixAt !== undefined && s.walk.lastFixAt > now) s.walk.lastFixAt = now;
  if (s.base && s.base.movedAt !== null && s.base.movedAt > now) s.base.movedAt = now;
  if (s.walk.anchor && s.walk.anchor.t > now) s.walk.anchor = null;

  const maxHumiliated = now + 15 * MIN_MS;
  if (s.humiliatedUntil !== null && s.humiliatedUntil > maxHumiliated) {
    s.humiliatedUntil = maxHumiliated;
  }

  const nextMidnightDate = new Date(now);
  nextMidnightDate.setHours(24, 0, 0, 0);
  const nextMidnight = nextMidnightDate.getTime();
  for (const key of Object.keys(s.cooldowns)) {
    const val = s.cooldowns[key];
    const maxVal = key.startsWith('travel:')
      ? now + HOUR_MS
      : key.startsWith('zone:')
        ? now + 30 * MIN_MS
        : nextMidnight;
    if (val > maxVal) s.cooldowns[key] = maxVal;
  }

  const maxOffer = now + 2 * HOUR_MS;
  for (const offer of Object.values(s.tavernOffers)) {
    if (offer.expires > maxOffer) offer.expires = maxOffer;
  }

  const maxSpawn = now + 20 * MIN_MS;
  for (const sp of s.spawns) {
    if (!sp.tutorial && sp.expires > maxSpawn) sp.expires = maxSpawn;
  }
}

/** Add or remove consumables in inventory, deleting empty keys. */
export function addItem(s: GameState, id: string, n = 1): void {
  s.inventory[id] = (s.inventory[id] ?? 0) + n;
  if (s.inventory[id] <= 0) delete s.inventory[id];
}

/** Buy a consumable from a shop. Returns false if coins are insufficient. */
export function buyConsumable(s: GameState, itemId: string, price: number): boolean {
  if (s.coins < price) return false;
  s.coins -= price;
  addItem(s, itemId);
  return true;
}

/** Sell one consumable from inventory. Returns false if not owned. */
export function sellConsumable(s: GameState, itemId: string, price: number): boolean {
  if (!(s.inventory[itemId] > 0)) return false;
  addItem(s, itemId, -1);
  s.coins += price;
  return true;
}

/** Buy a piece of gear from a shop and place it on daily sold-out cooldown. */
export function buyGearItem(s: GameState, gear: Gear, price: number, maxBag: number, boughtKey: string, cooldownMs: number): boolean {
  if (s.coins < price || s.gear.length >= maxBag) return false;
  if (boughtKey && onCooldown(s, boughtKey) > 0) return false;
  s.coins -= price;
  grantGear(s, { ...gear, affixes: [...gear.affixes], uid: uid('g') });
  setCooldown(s, boughtKey, cooldownMs);
  return true;
}

/** Dismiss a party companion, returning equipped gear to the bag. */
export function dismissCompanion(s: GameState, c: Character): boolean {
  if (!s.companions.includes(c)) return false;
  if (c.weapon) s.gear.push(c.weapon);
  if (c.accessory) s.gear.push(c.accessory);
  s.companions = s.companions.filter((x) => x !== c);
  addLog(s, `${c.name} left the party.`);
  return true;
}
