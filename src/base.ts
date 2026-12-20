import { BASE_REST_KIND } from './data/places';
import { cost } from './data/economy';
import { storyOnBaseMoved } from './campaign';
import { addLog, COMPANION_DEPOT, maxCompanions } from './state';
import type { Character, GameState, Gear } from './types';
import { distance } from './util';

/**
 * The player's Base: a spot they choose on the map. Cheap rest (data/places.ts BASE_REST_KIND),
 * a storage for gear that is safe from everything, and it can be moved once a week for a small fee.
 */
export const BASE = {
  /** Interaction radius in metres (same as places). */
  radius: 25,
  storageMax: 100,
  /** Moving costs this × player level coins. Setting it up the first time is free. */
  moveCostPerLevel: 50,
};
export const BASE_REST = BASE_REST_KIND;

/** The weekly move allowance resets on Sunday at 23:59 local time: the last reset at or before `now`. */
export function lastWeeklyReset(now = Date.now()): number {
  const d = new Date(now);
  let t = new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay(), 23, 59, 0, 0);
  if (t.getTime() > now) t = new Date(t.getFullYear(), t.getMonth(), t.getDate() - 7, 23, 59, 0, 0);
  return t.getTime();
}

export function nextWeeklyReset(now = Date.now()): number {
  const t = new Date(lastWeeklyReset(now));
  return new Date(t.getFullYear(), t.getMonth(), t.getDate() + 7, 23, 59, 0, 0).getTime();
}

export function moveCost(s: GameState): number {
  return cost(BASE.moveCostPerLevel * s.player.level);
}

/** Already moved since the last Sunday 23:59? Setting up the first time doesn't count. */
export function movedThisWeek(s: GameState, now = Date.now()): boolean {
  return !!s.base?.movedAt && s.base.movedAt >= lastWeeklyReset(now);
}

export type BaseMoveCheck = { ok: true; cost: number } | { ok: false; reason: string };

export function canPlaceBase(s: GameState, now = Date.now()): BaseMoveCheck {
  if (!s.base) return { ok: true, cost: 0 };
  if (movedThisWeek(s, now)) return { ok: false, reason: 'You already moved your Base this week.' };
  const cost = moveCost(s);
  if (s.coins < cost) return { ok: false, reason: `Moving costs ${cost} coins.` };
  return { ok: true, cost };
}

/** Set up the Base here (free) or move it here (once a week, paid). The storage moves with it. */
export function placeBase(s: GameState, at: { lat: number; lon: number }, now = Date.now()): BaseMoveCheck {
  const c = canPlaceBase(s, now);
  if (!c.ok) return c;
  if (s.base) {
    s.coins -= c.cost;
    s.base.lat = at.lat;
    s.base.lon = at.lon;
    s.base.movedAt = now;
    storyOnBaseMoved(s);
    addLog(s, `You moved your Base (${c.cost} coins). The boxes came too.`);
  } else {
    s.base = { lat: at.lat, lon: at.lon, setAt: now, movedAt: null, storage: [] };
    storyOnBaseMoved(s);
    addLog(s, 'You set up your Base. Home, sweet questionable home.');
  }
  return c;
}

export function atBase(s: GameState, pos: { lat: number; lon: number } | null): boolean {
  return !!s.base && !!pos && distance(pos, s.base) <= BASE.radius;
}

export function storageFull(s: GameState): boolean {
  return !!s.base && s.base.storage.length >= BASE.storageMax;
}

/** Bag → storage. Returns false if there is no Base, the piece isn't in the bag or storage is full. */
export function deposit(s: GameState, g: Gear): boolean {
  if (!s.base || storageFull(s) || !s.gear.includes(g)) return false;
  s.gear = s.gear.filter((x) => x !== g);
  s.base.storage.push(g);
  return true;
}

/** Storage → bag. Fails if the bag is full. */
export function withdraw(s: GameState, g: Gear, bagMax: number): boolean {
  if (!s.base || s.gear.length >= bagMax || !s.base.storage.includes(g)) return false;
  s.base.storage = s.base.storage.filter((x) => x !== g);
  s.gear.push(g);
  return true;
}

// ---------- companions waiting at the Base ----------

/** Party → Base. The player can't be stored. Only at the Base (checked by the caller). */
export function storeCompanion(s: GameState, c: Character): boolean {
  if (!s.base || s.reserve.length >= COMPANION_DEPOT || !s.companions.includes(c)) return false;
  s.companions = s.companions.filter((x) => x !== c);
  s.reserve.push(c);
  addLog(s, `${c.name} stays at the Base.`);
  return true;
}

/** Base → party, if there is room. */
export function takeCompanion(s: GameState, c: Character): boolean {
  if (!s.base || s.companions.length >= maxCompanions(s) || !s.reserve.includes(c)) return false;
  s.reserve = s.reserve.filter((x) => x !== c);
  s.companions.push(c);
  addLog(s, `${c.name} joins the party again.`);
  return true;
}

/** Swap a party member with one waiting at the Base. */
export function swapCompanion(s: GameState, out: Character, inn: Character): boolean {
  if (!s.base || !s.companions.includes(out) || !s.reserve.includes(inn)) return false;
  s.companions = s.companions.map((x) => (x === out ? inn : x));
  s.reserve = s.reserve.map((x) => (x === inn ? out : x));
  addLog(s, `${inn.name} takes ${out.name}'s place in the party.`);
  return true;
}
