import type { GameState } from './types';
import { chance, distance } from './util';

export const WALK = {
  rollEvery: 50, // metres
  encounterChance: 0.15,
  minStep: 5, // metres; smaller moves are GPS noise
  maxSpeedKmh: 25, // faster moves (vehicles) don't count
  maxAccuracy: 50, // metres; worse fixes are ignored
};

export interface PositionUpdate {
  lat: number;
  lon: number;
  accuracy: number;
  time: number;
  /** Simulated walking in debug mode: counts distance, ignores the speed filter. */
  simulated?: boolean;
  /** Teleport: moves without counting distance. */
  teleport?: boolean;
}

export interface WalkResult {
  accepted: boolean;
  counted: number;
  encounter: boolean;
  reason?: 'accuracy' | 'noise' | 'speed' | 'teleport';
}

/** Process a position fix: accumulate walked distance and roll for random encounters. */
export function processPosition(s: GameState, p: PositionUpdate, canEncounter: boolean): WalkResult {
  if (!p.simulated && !p.teleport && p.accuracy > WALK.maxAccuracy) {
    return { accepted: false, counted: 0, encounter: false, reason: 'accuracy' };
  }
  const w = s.walk;
  s.lastPos = { lat: p.lat, lon: p.lon };
  if (!w.anchor || p.teleport) {
    w.anchor = { lat: p.lat, lon: p.lon, t: p.time };
    return { accepted: true, counted: 0, encounter: false, reason: p.teleport ? 'teleport' : undefined };
  }
  const d = distance(w.anchor, p);
  if (d < WALK.minStep) return { accepted: true, counted: 0, encounter: false, reason: 'noise' };

  const dt = Math.max(0.001, (p.time - w.anchor.t) / 1000);
  const kmh = (d / dt) * 3.6;
  w.anchor = { lat: p.lat, lon: p.lon, t: p.time };
  if (!p.simulated && kmh > WALK.maxSpeedKmh) {
    return { accepted: true, counted: 0, encounter: false, reason: 'speed' };
  }

  w.total += d;
  let encounter = false;
  if (canEncounter) {
    w.sinceRoll += d;
    while (w.sinceRoll >= WALK.rollEvery) {
      w.sinceRoll -= WALK.rollEvery;
      if (!encounter && chance(WALK.encounterChance)) encounter = true;
    }
    if (encounter) w.sinceRoll = 0;
  }
  return { accepted: true, counted: d, encounter };
}
