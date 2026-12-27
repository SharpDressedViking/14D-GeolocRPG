import { grantItem } from './gear';
import { income } from './data/economy';
import { noteCoins, noteFind, noteWalk } from './journal';
import { baseShareXp, gainXp, maxStats } from './character';
import { DAILY_GOALS, FINDS, type FindDef } from './data/finds';
import { party } from './state';
import type { GameState } from './types';
import { chance, distance, formatDistance, rand, randInt } from './util';

export const WALK = {
  rollEvery: 50, // metres
  findChance: 0.05, // per roll: about one find per km
  minStep: 5, // metres; smaller moves are GPS noise
  maxSpeedKmh: 20, // faster moves (vehicles) don't count
  maxAccuracy: 50, // metres; worse fixes are ignored
  /** A longer pause between fixes (app in background, closed, GPS lost) starts a fresh
   *  segment: whatever happened meanwhile (e.g. a car ride) is never counted. */
  maxGapMs: 20_000,
};

export interface PositionUpdate {
  lat: number;
  lon: number;
  accuracy: number;
  time: number;
  /** Simulated walking in debug mode: counts distance, ignores the speed filter. */
  simulated?: boolean;
  /** Teleport: moves without counting distance (debug tap, or the app coming back from background). */
  teleport?: boolean;
}

export interface WalkResult {
  accepted: boolean;
  counted: number;
  /** Something found along the way (already applied to the state). */
  find?: string;
  /** Daily goal messages (already applied to the state). */
  daily?: string[];
  reason?: 'accuracy' | 'noise' | 'speed' | 'teleport' | 'gap';
}

/** Process a position fix: accumulate walked distance and roll for finds along the way. */
export function processPosition(s: GameState, p: PositionUpdate, canFind: boolean, claimDaily = true): WalkResult {
  const w = s.walk;
  s.lastPos = { lat: p.lat, lon: p.lon };
  const gap = !p.simulated && w.lastFixAt != null && p.time - w.lastFixAt > WALK.maxGapMs;
  w.lastFixAt = p.time;
  // A poor fix still moves the player (otherwise the marker sticks to an old or
  // simulated position indoors), but it never counts as walked distance and the
  // next good fix starts a fresh segment.
  if (!p.simulated && !p.teleport && p.accuracy > WALK.maxAccuracy) {
    w.anchor = null;
    return { accepted: true, counted: 0, reason: 'accuracy' };
  }
  if (!w.anchor || p.teleport || gap) {
    w.anchor = { lat: p.lat, lon: p.lon, t: p.time };
    return { accepted: true, counted: 0, reason: p.teleport ? 'teleport' : gap ? 'gap' : undefined };
  }
  const d = distance(w.anchor, p);
  if (d < WALK.minStep) return { accepted: true, counted: 0, reason: 'noise' };

  const dt = Math.max(0.001, (p.time - w.anchor.t) / 1000);
  const kmh = (d / dt) * 3.6;
  w.anchor = { lat: p.lat, lon: p.lon, t: p.time };
  if (!p.simulated && kmh > WALK.maxSpeedKmh) {
    return { accepted: true, counted: 0, reason: 'speed' };
  }

  w.total += d;
  const daily = addDailyDistance(s, d, p.time, claimDaily);
  if (!p.simulated) noteWalk(s, d, w.day, w.today);
  let find: string | undefined;
  if (canFind) {
    w.sinceRoll += d;
    while (w.sinceRoll >= WALK.rollEvery) {
      w.sinceRoll -= WALK.rollEvery;
      if (!find && chance(WALK.findChance)) find = applyFind(s, pickFind());
    }
  }
  return { accepted: true, counted: d, find, daily: daily.length ? daily : undefined };
}

export function localDay(time: number): string {
  const d = new Date(time);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Adds distance to today's total, resetting at local midnight, and optionally awards daily goals reached. */
export function addDailyDistance(s: GameState, metres: number, time: number, claimRewards = true): string[] {
  const w = s.walk;
  const day = localDay(time);
  if (w.day !== day) {
    w.day = day;
    w.today = 0;
    w.goalsClaimed = 0;
  }
  w.today += metres;
  return claimRewards ? claimDailyGoals(s, time) : [];
}

/** Awards any daily walk goals already reached for the current local day (DES-36). */
export function claimDailyGoals(s: GameState, time = Date.now()): string[] {
  const w = s.walk;
  const day = localDay(time);
  if (w.day !== day) {
    w.day = day;
    w.today = 0;
    w.goalsClaimed = 0;
    return [];
  }
  const msgs: string[] = [];
  while (w.goalsClaimed < DAILY_GOALS.length && w.today >= DAILY_GOALS[w.goalsClaimed].metres) {
    const g = DAILY_GOALS[w.goalsClaimed];
    w.goalsClaimed++;
    const gc = income(g.coins);
    s.coins += gc;
    noteCoins(s, gc);
    let reward = `🪙 +${gc}, ⭐ +${g.xp} XP`;
    if (g.item) {
      reward += `, ${grantItem(s, g.item)}`;
    }
    msgs.push(`🚶 Daily walk: ${formatDistance(g.metres)} today! ${reward}`);
    for (const c of party(s)) msgs.push(...gainXp(c, g.xp));
    msgs.push(...baseShareXp(s, g.xp));
  }
  return msgs;
}

/** Next daily goal not yet reached, or null when all are done today. */
export function nextDailyGoal(s: GameState, now = Date.now()): { metres: number; today: number } | null {
  const today = s.walk.day === localDay(now) ? s.walk.today : 0;
  const claimed = s.walk.day === localDay(now) ? s.walk.goalsClaimed : 0;
  const g = DAILY_GOALS[claimed];
  return g ? { metres: g.metres, today } : null;
}

function pickFind(): FindDef {
  const total = FINDS.reduce((a, f) => a + f.weight, 0);
  let r = rand() * total;
  for (const f of FINDS) if ((r -= f.weight) < 0) return f;
  return FINDS[0];
}

/** Applies a find to the state and returns the message to show. */
export function applyFind(s: GameState, f: FindDef): string {
  noteFind(s);
  let reward = '';
  if (f.coins) {
    const n = income(randInt(f.coins[0], f.coins[1]));
    s.coins += n;
    noteCoins(s, n);
    reward = `🪙 +${n}`;
  }
  if (f.item) {
    reward = grantItem(s, f.item);
  }
  if (f.effects) {
    const p = s.player;
    const m = maxStats(p);
    const icons = { dignity: '🎩', caffeine: '☕', patience: '🧘' };
    reward = Object.entries(f.effects)
      .map(([k, v]) => {
        const r = k as keyof typeof icons;
        p.cur[r] = Math.min(m[r], p.cur[r] + v!);
        return `${icons[r]} +${v}`;
      })
      .join(' ');
  }
  return `🔎 ${f.text} ${reward}`;
}
