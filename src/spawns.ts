import { rollEncounter } from './combat';
import type { GameState, Spawn } from './types';
import { distance, offset, rand, randInt, uid } from './util';

/** Enemies wandering on the map. The player picks fights by walking close and tapping them. */
export const SPAWN = {
  target: 10, // enemy groups kept within `radius` of the player: ~3 within 120 m (on screen). Was 7 in 250 m.
  radius: 200, // metres (was 250)
  minDist: 50, // new spawns never appear right on top of the player
  despawnDist: 500, // groups left this far behind disappear
  lifetimeMin: 10 * 60 * 1000,
  lifetimeMax: 20 * 60 * 1000,
  refillMs: 10 * 1000, // one new group every 10 s while below target (was 15 s)
  tapRange: 40, // metres: how close you must be to start the fight
  /** Groups wander slowly (well below walking pace) and stop once you are in tap range. */
  wanderSpeed: 0.4, // m/s
  wanderStepMs: 3000, // positions update this often
  wanderTurn: Math.PI / 4, // max heading change per step
};

let lastWander = 0;

/** Moves every group a small step along a slowly turning heading. Returns true when anything moved. */
export function wanderSpawns(s: GameState, at: { lat: number; lon: number }, now = Date.now()): boolean {
  if (lastWander === 0 || now - lastWander > 60_000) {
    lastWander = now;
    return false;
  }
  const dt = now - lastWander;
  if (dt < SPAWN.wanderStepMs) return false;
  lastWander = now;
  const step = (SPAWN.wanderSpeed * dt) / 1000;
  let moved = false;
  for (const sp of s.spawns) {
    if (distance(at, sp) <= SPAWN.tapRange) continue; // waits for you
    sp.dir = (sp.dir ?? rand() * Math.PI * 2) + (rand() * 2 - 1) * SPAWN.wanderTurn;
    const p = offset(sp, Math.cos(sp.dir) * step, Math.sin(sp.dir) * step);
    if (distance(at, p) < SPAWN.tapRange) continue; // never walks into you
    sp.lat = p.lat;
    sp.lon = p.lon;
    moved = true;
  }
  return moved;
}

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
