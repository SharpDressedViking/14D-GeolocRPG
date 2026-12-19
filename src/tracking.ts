import { currentStep } from './campaign';
import { ENEMIES } from './data/enemies';
import { PLACES } from './data/places';
import { guideStep } from './guide';
import type { GameState, Poi, Quest } from './types';
import { distance } from './util';

/**
 * The active (tracked) mission and where its next objective is, for the arrow on the map (user, 19/12).
 * One mission is active: the story ('story') or a quest id. A newly accepted quest or a started story step
 * becomes active; while the tutorial runs, its objective is always the active one.
 */

export const STORY_TRACK = 'story';

export interface TrackTarget {
  lat: number;
  lon: number;
  /** What is there, e.g. "The Practice Pub" or "Veteran Pigeon". */
  label: string;
  icon: string;
}

type Pt = { lat: number; lon: number };

function nearest<T extends Pt>(from: Pt, list: T[]): T | undefined {
  let best: T | undefined;
  let bd = Infinity;
  for (const x of list) {
    const d = distance(from, x);
    if (d < bd) { bd = d; best = x; }
  }
  return best;
}

function poiTarget(p: Poi | undefined): TrackTarget | null {
  return p ? { lat: p.lat, lon: p.lon, label: p.name, icon: PLACES[p.type].icon } : null;
}

function spawnTarget(s: GameState, from: Pt, filter: (enemyIds: string[]) => boolean = () => true): TrackTarget | null {
  const sp = nearest(from, s.spawns.filter((x) => filter(x.enemies.map((e) => e.id))));
  if (!sp) return null;
  const def = ENEMIES[sp.enemies[0].id];
  return { lat: sp.lat, lon: sp.lon, label: def.name, icon: def.icon };
}

function handInTarget(from: Pt, pois: Poi[]): TrackTarget | null {
  return poiTarget(nearest(from, pois.filter((p) => p.type === 'tavern' || p.type === 'guild')));
}

function zoneTarget(z: { lat: number; lon: number; name: string } | null | undefined): TrackTarget | null {
  return z ? { lat: z.lat, lon: z.lon, label: z.name, icon: '☠️' } : null;
}

/** Which mission is active now: the tutorial while it runs, else the chosen one, else the story or the first quest. */
export function activeTrack(s: GameState): string | null {
  if (guideStep(s)) return 'tutorial';
  const t = s.tracked;
  if (t === STORY_TRACK && s.campaign.started) return t;
  if (t && s.quests.some((q) => q.id === t)) return t;
  if (s.campaign.started) return STORY_TRACK;
  return s.quests[0]?.id ?? null;
}

/** Make a mission the active one (no effect on the tutorial, which stays active until it ends). */
export function setTrack(s: GameState, id: string): void {
  s.tracked = id;
}

function tutorialTarget(s: GameState, from: Pt, pois: Poi[]): TrackTarget | null {
  const t = s.tutorial;
  const all = [...pois, ...t.places];
  const place = (id: string | null) => poiTarget(id ? all.find((p) => p.id === id) : undefined);
  const spawn = () => {
    const sp = s.spawns.find((x) => x.id === t.spawnId);
    if (!sp) return null;
    const def = ENEMIES[sp.enemies[0].id];
    return { lat: sp.lat, lon: sp.lon, label: def.name, icon: def.icon };
  };
  switch (guideStep(s)) {
    case 'fight': return spawn();
    case 'tavern':
    case 'recruit': return place(t.tavernId);
    case 'quest': {
      const q = s.quests.find((x) => x.tutorial);
      if (q && !q.done) return spawn();
      return place(t.tavernId) ?? handInTarget(from, all);
    }
    case 'shop': return t.shopVisited ? null : place(t.shopId);
    case 'zone': return zoneTarget(t.zone);
    default: return null;
  }
}

function questTarget(s: GameState, q: Quest, from: Pt, pois: Poi[]): TrackTarget | null {
  if (q.done) return handInTarget(from, pois);
  switch (q.kind) {
    case 'delivery': return poiTarget(q.pickedUp ? q.dropPoi : q.pickupPoi);
    case 'pestControl': return spawnTarget(s, from, (ids) => ids.includes(q.enemyId!));
    case 'bounty': return spawnTarget(s, from);
    case 'zoneClearing': return zoneTarget(nearest(from, s.zones.list.filter((z) => z.found && !z.cleared && !z.lost)));
    case 'errands': return poiTarget(nearest(from, pois.filter((p) => p.type === q.placeType && !(q.visited ?? []).includes(p.id))));
    default: return null; // patrol: walk anywhere
  }
}

function storyTarget(s: GameState, from: Pt, pois: Poi[]): TrackTarget | null {
  const c = s.campaign;
  const step = currentStep(s);
  if (!c.started || !step) return null;
  switch (step.kind) {
    case 'visit':
    case 'fight': return c.place ? { lat: c.place.lat, lon: c.place.lon, label: c.place.name, icon: '📣' } : null;
    case 'zone': return zoneTarget(c.zone) ?? (c.place ? { lat: c.place.lat, lon: c.place.lon, label: c.place.name, icon: '📣' } : null);
    case 'errands': return poiTarget(nearest(from, pois.filter((p) => p.type !== 'hostile' && !c.visited.includes(p.type))));
    case 'defeat': return spawnTarget(s, from);
    default: return null; // walk
  }
}

/** Where the active mission's next objective is, or null (nothing to point at, e.g. "walk 1 km"). */
export function trackTarget(s: GameState, from: Pt | null, pois: Poi[]): TrackTarget | null {
  if (!from) return null;
  const id = activeTrack(s);
  if (!id) return null;
  if (id === 'tutorial') return tutorialTarget(s, from, pois);
  if (id === STORY_TRACK) return storyTarget(s, from, pois);
  const q = s.quests.find((x) => x.id === id);
  return q ? questTarget(s, q, from, pois) : null;
}
