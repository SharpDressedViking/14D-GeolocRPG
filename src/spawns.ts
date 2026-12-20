import { rollEncounter } from './combat';
import { roadsNear, ROADS, type RoadIndex } from './roads';
import type { GameState, Spawn } from './types';
import { distance, offset, rand, randInt, uid } from './util';

/** Enemies wandering on the map. The player picks fights by walking close and tapping them. */
export const SPAWN = {
  target: 8, // enemy groups kept within `radius` of the player: ~3 on screen at zoom 18.25, more at 17.75 (since 20/12)
  radius: 180, // metres
  minDist: 45, // new spawns never appear right on top of the player
  despawnDist: 500, // groups left this far behind disappear
  lifetimeMin: 10 * 60 * 1000,
  lifetimeMax: 20 * 60 * 1000,
  refillMs: 10 * 1000, // one new group every 10 s while below target (was 15 s)
  tapRange: 40, // metres: how close you must be to start the fight
  /** Groups wander slowly (well below walking pace) and stop once you are in tap range. */
  wanderSpeed: 0.6, // m/s
  wanderStepMs: 3000, // positions update this often
  wanderMaxGapMs: 10_000, // longer pauses don't catch up (no rushing after a fight/background)
  wanderTurn: Math.PI / 4, // max heading change per step
};

let lastWander = 0;

/** Moves every group a small step along a slowly turning heading. Returns true when anything moved. */
export function wanderSpawns(s: GameState, at: { lat: number; lon: number }, now = Date.now()): boolean {
  // Nobody watches a hidden app (and its timers are throttled to ~1/min there), and after
  // a pause (fight, background) groups just carry on from where they are: no catch-up
  // jumps that would make them rush across the map.
  const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
  if (hidden || lastWander === 0 || now < lastWander || now - lastWander > SPAWN.wanderMaxGapMs) {
    lastWander = now;
    return false;
  }
  const dt = now - lastWander;
  if (dt < SPAWN.wanderStepMs) return false;
  lastWander = now;
  const step = (SPAWN.wanderSpeed * dt) / 1000;
  const roads = usableRoads(at);
  let moved = false;
  for (const sp of s.spawns) {
    if (sp.tutorial) continue; // tutorial enemies stay put
    if (distance(at, sp) <= SPAWN.tapRange) continue; // waits for you
    const next = roads ? roadStep(roads, sp, step) : freeStep(sp, step);
    if (!next || distance(at, next) < SPAWN.tapRange) continue; // never walks into you
    sp.lat = next.lat;
    sp.lon = next.lon;
    moved = true;
  }
  return moved;
}

function randomPoint(at: { lat: number; lon: number }): { lat: number; lon: number } {
  const angle = rand() * Math.PI * 2;
  // sqrt for an even spread over the ring's area
  const r = Math.sqrt(SPAWN.minDist ** 2 + rand() * (SPAWN.radius ** 2 - SPAWN.minDist ** 2));
  return offset(at, Math.cos(angle) * r, Math.sin(angle) * r);
}

/** A random spot in the ring; with road data, on a walkable way (a few tries, then anywhere). */
function spawnPoint(at: { lat: number; lon: number }): { lat: number; lon: number } {
  const roads = usableRoads(at);
  if (!roads) return randomPoint(at);
  for (let i = 0; i < 12; i++) {
    const p = randomPoint(at);
    const n = roads.nearest(p);
    if (!n || n.dist > ROADS.cell) continue;
    const q = { lat: n.lat, lon: n.lon };
    const d = distance(at, q);
    if (d >= SPAWN.minDist && d <= SPAWN.radius) return q;
  }
  return randomPoint(at);
}

function usableRoads(at: { lat: number; lon: number }): RoadIndex | null {
  const r = roadsNear(at);
  return r && r.segments > 0 ? r : null;
}

function makeSpawn(s: GameState, at: { lat: number; lon: number }, now: number): Spawn {
  const p = spawnPoint(at);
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
  // Tutorial, first step: only the tutorial enemy is on the map.
  if (s.tutorial && !s.tutorial.done && s.tutorial.step === 0) {
    const n = s.spawns.length;
    s.spawns = s.spawns.filter((sp) => sp.tutorial);
    return changed || s.spawns.length !== n;
  }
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

function freeStep(sp: Spawn, step: number): { lat: number; lon: number } {
  sp.dir = (sp.dir ?? rand() * Math.PI * 2) + (rand() * 2 - 1) * SPAWN.wanderTurn;
  return offset(sp, Math.cos(sp.dir) * step, Math.sin(sp.dir) * step);
}

/**
 * One step that stays within ROADS.offroad of a walkable way: random turns, but headings
 * along the street are preferred and a dead end makes the group turn back.
 * A group that is off the network (spawned before roads loaded) walks back to the nearest way.
 */
function roadStep(roads: RoadIndex, sp: Spawn, step: number): { lat: number; lon: number } | null {
  const here = roads.nearest(sp);
  if (!here) return freeStep(sp, step); // far from any known way: nothing to follow
  if (here.dist > ROADS.offroad) {
    // offset() takes metres north/east; bearing is clockwise from north
    sp.dir = Math.atan2(
      (here.lon - sp.lon) * Math.cos((sp.lat * Math.PI) / 180),
      here.lat - sp.lat,
    );
    return offset(sp, Math.cos(sp.dir) * Math.min(step, here.dist), Math.sin(sp.dir) * Math.min(step, here.dist));
  }
  const dir = sp.dir ?? (rand() < 0.5 ? here.bearing : here.bearing + Math.PI);
  // along-street heading closest to the current one
  const along = Math.cos(here.bearing - dir) >= 0 ? here.bearing : here.bearing + Math.PI;
  const options: { dir: number; w: number }[] = [];
  for (let i = 0; i < 6; i++) {
    const base = i < 3 ? along : dir; // half follow the street, half keep the own heading
    options.push({ dir: base + (rand() * 2 - 1) * SPAWN.wanderTurn, w: i < 3 ? 3 : 1 });
  }
  options.push({ dir: dir + Math.PI + (rand() * 2 - 1) * SPAWN.wanderTurn, w: 0.2 }); // turn back (dead ends)
  const valid = options
    .map((o) => ({ ...o, p: offset(sp, Math.cos(o.dir) * step, Math.sin(o.dir) * step) }))
    .filter((o) => roads.walkable(o.p));
  if (valid.length === 0) return null;
  let r = rand() * valid.reduce((a, o) => a + o.w, 0);
  for (const o of valid) {
    r -= o.w;
    if (r <= 0) {
      sp.dir = o.dir;
      return o.p;
    }
  }
  sp.dir = valid[valid.length - 1].dir;
  return valid[valid.length - 1].p;
}

/** Debug: replace all spawns with a full set around the player. */
export function respawnAll(s: GameState, at: { lat: number; lon: number }, now = Date.now()): void {
  s.spawns = Array.from({ length: SPAWN.target }, () => makeSpawn(s, at, now));
  s.lastSpawnAt = now;
}

export function removeSpawn(s: GameState, id: string): void {
  s.spawns = s.spawns.filter((sp) => sp.id !== id);
}
