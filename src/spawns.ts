import { rollEncounter } from './combat';
import type { GameState, Spawn } from './types';
import { distance, offset, rand, randInt, uid } from './util';

/** Enemies wandering on the map. The player picks fights by walking close and tapping them. */
export const SPAWN = {
  target: 3, // enemy groups kept within `radius` of the player (7 within 250 m before the closer zoom)
  radius: 120, // metres: about half the screen width at the fixed zoom, so they are on screen
  minDist: 50, // new spawns never appear right on top of the player
  despawnDist: 300, // groups left this far behind disappear
  lifetimeMin: 10 * 60 * 1000,
  lifetimeMax: 20 * 60 * 1000,
  refillMs: 15 * 1000, // one new group every 15 s while below target (was 20 s until 2026-12-16)
  tapRange: 40, // metres: how close you must be to start the fight
};

function makeSpawn(s: GameState, at: { lat: number; lon: number }, now: number): Spawn {
  const angle = rand() * Math.PI * 2;
  // sqrt for an even spread over the ring's area
  const r = Math.sqrt(SPAWN.minDist ** 2 + rand() * (SPAWN.radius ** 2 - SPAWN.minDist ** 2));
  const p = offset(at, Math.cos(angle) * r, Math.sin(angle) * r);
  return {
    id: uid('sp'),
    lat: p.lat,
    lon: p.lon,
    enemies: rollEncounter(s),
    expires: now + randInt(SPAWN.lifetimeMin, SPAWN.lifetimeMax),
  };
}

/**
 * Removes expired and far-away spawns and adds new ones around the player.
 * Arriving in an empty area fills half the target at once; the rest trickles in.
 * Returns true when the list changed.
 */
export function updateSpawns(s: GameState, at: { lat: number; lon: number }, now = Date.now()): boolean {
  const before = s.spawns.length;
  s.spawns = s.spawns.filter((sp) => sp.expires > now && distance(at, sp) <= SPAWN.despawnDist);
  let changed = s.spawns.length !== before;
  const near = s.spawns.filter((sp) => distance(at, sp) <= SPAWN.radius).length;
  if (near === 0) {
    for (let i = 0; i < Math.ceil(SPAWN.target / 2); i++) s.spawns.push(makeSpawn(s, at, now));
    s.lastSpawnAt = now;
    return true;
  }
  if (near < SPAWN.target && now - s.lastSpawnAt >= SPAWN.refillMs) {
    s.spawns.push(makeSpawn(s, at, now));
    s.lastSpawnAt = now;
    changed = true;
  }
  return changed;
}

/** Debug: replace all spawns with a full set around the player. */
export function respawnAll(s: GameState, at: { lat: number; lon: number }, now = Date.now()): void {
  s.spawns = Array.from({ length: SPAWN.target }, () => makeSpawn(s, at, now));
  s.lastSpawnAt = now;
}

export function removeSpawn(s: GameState, id: string): void {
  s.spawns = s.spawns.filter((sp) => sp.id !== id);
}
