import { baseShareXp, createUnique, gainXp } from './character';
import { income } from './data/economy';
import type { EnemySpec } from './combat';
import { ACTS, STEP_REWARD, STEPS_PER_DAY, STORY_RADIUS, STORY_RANGE, type StoryAct, type StoryStep } from './data/campaign';
import { MAX_LEVEL } from './data/classes';
import { enemiesForLevel } from './data/enemies';
import type { AffixId } from './data/gear';
import { ITEMS } from './data/items';
import { PLACES } from './data/places';
import { UNIQUES } from './data/uniques';
import { makeGear } from './gear';
import { noteCoins } from './journal';
import { addLog, COMPANION_DEPOT, maxCompanions, party } from './state';
import type { GameState, PlaceType, Poi, StoryPlace, Zone } from './types';
import { distance, formatDistance, offset, pick, rand } from './util';
import { localDay } from './walk';
import { cellOf } from './zones';

/**
 * Main quest campaign "Out of Order": data in data/campaign.ts.
 * Flow per step: available (level for a new act, and fewer than STEPS_PER_DAY done today) → started
 * (intro read, place fixed around the Base) → done (outro, small reward). After the day's last step
 * the act's `pause` lines say why the story waits for tomorrow.
 * The last step of an act is a story zone; then the player spares the boss or takes their item.
 */

export function currentAct(s: GameState): StoryAct | undefined {
  return ACTS[s.campaign.act];
}

export function currentStep(s: GameState): StoryStep | undefined {
  return currentAct(s)?.steps[s.campaign.step];
}

export type StoryStatus =
  | { kind: 'choice' } // act boss beaten: spare or take the item
  | { kind: 'ready' } // a step can be started now
  | { kind: 'active' } // a step is under way
  | { kind: 'tutorial' } // Act I opens when the tutorial ends
  | { kind: 'level'; level: number } // next act needs this level
  | { kind: 'tomorrow' } // already done STEPS_PER_DAY steps today
  | { kind: 'end' }; // nothing more written yet

/** Story steps completed today (local day). */
export function stepsDoneToday(s: GameState, now = Date.now()): number {
  const c = s.campaign;
  return c.lastDoneDay === localDay(now) ? (c.doneToday ?? 1) : 0;
}

/** Debug: the day's story steps are available again. */
export function resetStoryDay(s: GameState): void {
  s.campaign.lastDoneDay = null;
  s.campaign.doneToday = 0;
}

export function storyStatus(s: GameState, now = Date.now()): StoryStatus {
  const c = s.campaign;
  if (c.pendingChoice !== null) return { kind: 'choice' };
  const act = currentAct(s);
  if (!act) return { kind: 'end' };
  if (c.started) return { kind: 'active' };
  if (c.act === 0 && c.step === 0 && s.tutorial && !s.tutorial.done) return { kind: 'tutorial' };
  if (stepsDoneToday(s, now) >= STEPS_PER_DAY) return { kind: 'tomorrow' };
  if (c.step === 0 && s.player.level < act.minLevel) return { kind: 'level', level: act.minLevel };
  return { kind: 'ready' };
}

/** Objective text of the current step, with its place and count filled in. */
export function stepText(s: GameState, step = currentStep(s)): string {
  if (!step) return '';
  const count = step.kind === 'walk' ? formatDistance(step.count ?? 0) : String(step.count ?? '');
  return step.text.replace('{P}', s.campaign.place?.name ?? 'a place near your Base').replace('{N}', count);
}

/** Progress line of the current step, e.g. "2/3 kinds of places". */
export function stepProgress(s: GameState, from?: { lat: number; lon: number } | null): string {
  const step = currentStep(s);
  const c = s.campaign;
  if (!step || !c.started) return '';
  const where = c.place ? `${c.place.name}${from ? ` · ${formatDistance(distance(from, c.place))} away` : ''}` : 'Looking for a place near your Base…';
  switch (step.kind) {
    case 'errands': return `${c.visited.length}/${step.count} kinds of places visited`;
    case 'walk': return `${formatDistance(c.progress)} / ${formatDistance(step.count!)} walked`;
    case 'defeat': return `${c.progress}/${step.count} fights won`;
    case 'visit': return `Go to ${where}`;
    case 'fight': return `Catch them at ${where}`;
    case 'zone': return `Story zone at ${where}`;
  }
}

/** Starts the current step: the act's light dialogue reply (first step only) and the fixed place. */
export function startStep(s: GameState, ctx: { pos: { lat: number; lon: number } | null; pois: Poi[] }, reply?: number, now = Date.now()): boolean {
  if (storyStatus(s, now).kind !== 'ready') return false;
  const c = s.campaign;
  if (c.step === 0 && reply !== undefined) c.replies[`act${c.act}`] = reply;
  c.started = true;
  c.progress = 0;
  c.visited = [];
  c.place = null;
  c.zone = null;
  ensurePlace(s, ctx.pos, ctx.pois);
  s.tracked = 'story'; // a started step becomes the active mission (src/tracking.ts)
  addLog(s, `📣 Story: ${currentStep(s)!.title}.`);
  return true;
}

/** Centre for story places: the Base, or the player when there is no Base. */
export function storyCentre(s: GameState, pos: { lat: number; lon: number } | null): { lat: number; lon: number } | null {
  return s.base ? { lat: s.base.lat, lon: s.base.lon } : pos;
}

/**
 * Fixes the place of a started visit / fight / zone step, once places are known.
 * Real places within STORY_RADIUS of the Base: preferred kind, then the fallback, then any;
 * with none at all, a spot 250-600 m from the Base.
 */
export function ensurePlace(s: GameState, pos: { lat: number; lon: number } | null, pois: Poi[], poisReady = true): boolean {
  const c = s.campaign;
  const step = currentStep(s);
  if (!c.started || !step?.place || c.place) return false;
  const centre = storyCentre(s, pos);
  if (!centre) return false;
  const near = pois.filter((p) => p.type !== 'hostile' && distance(centre, p) <= STORY_RADIUS);
  if (!near.length && !poisReady) return false; // wait for places to load
  c.place = pickStoryPlace(centre, near, step.place.primary, step.place.secondary);
  if (step.kind === 'zone') c.zone = makeStoryZone(s, step, c.place);
  return true;
}

export function pickStoryPlace(centre: { lat: number; lon: number }, near: Poi[], primary: PlaceType, secondary: PlaceType): StoryPlace {
  // Not right on the doorstep when there is a choice: a story step should take a short walk.
  const pickFrom = (list: Poi[]) => {
    const away = list.filter((p) => distance(centre, p) >= 100);
    return pick(away.length ? away : list);
  };
  for (const t of [primary, secondary]) {
    const list = near.filter((p) => p.type === t);
    if (list.length) return asPlace(pickFrom(list));
  }
  if (near.length) return asPlace(pickFrom(near));
  const d = 250 + rand() * 350;
  const a = rand() * 2 * Math.PI;
  const at = offset(centre, d * Math.cos(a), d * Math.sin(a));
  return { ...at, name: 'a quiet corner near your Base' };
}

function asPlace(p: Poi): StoryPlace {
  return { lat: p.lat, lon: p.lon, name: p.name, poiId: p.id };
}

function makeStoryZone(s: GameState, step: StoryStep, place: StoryPlace): Zone {
  const z: Zone = {
    id: `story:${s.campaign.act}:${s.campaign.step}`,
    name: step.zoneName ?? step.title,
    theme: 'queue',
    place: place.name,
    lat: place.lat,
    lon: place.lon,
    found: true,
    wave: 0,
    cleared: false,
    story: true,
  };
  // The story zone takes the place of today's Hostile Zone in its cell, if there is one.
  const key = cellKey(z);
  s.zones.list = s.zones.list.filter((x) => x.cleared || cellKey(x) !== key);
  if (!s.zones.cells.includes(key)) s.zones.cells.push(key);
  return z;
}

function cellKey(p: { lat: number; lon: number }): string {
  const c = cellOf(p);
  return `${c.row}:${c.col}`;
}

// ---------- progress hooks ----------

/** Entering the range of a place. */
export function storyOnVisit(s: GameState, poi: Poi, now = Date.now()): string[] {
  const c = s.campaign;
  const step = currentStep(s);
  if (!c.started || !step || poi.type === 'hostile') return [];
  if (step.kind === 'visit' && c.place?.poiId === poi.id) return completeStep(s, now);
  if (step.kind === 'errands' && !c.visited.includes(poi.type)) {
    c.visited.push(poi.type);
    if (c.visited.length >= step.count!) return completeStep(s, now);
    return [`📣 ${step.title}: ${c.visited.length}/${step.count} (${PLACES[poi.type].name}).`];
  }
  return [];
}

/** Every position: reaching a story spot that is not a real place. */
export function storyOnPosition(s: GameState, pos: { lat: number; lon: number }, now = Date.now()): string[] {
  const c = s.campaign;
  const step = currentStep(s);
  if (!c.started || step?.kind !== 'visit' || !c.place || c.place.poiId) return [];
  return distance(pos, c.place) <= STORY_RANGE ? completeStep(s, now) : [];
}

export function storyOnWalked(s: GameState, metres: number, now = Date.now()): string[] {
  const c = s.campaign;
  const step = currentStep(s);
  if (!c.started || step?.kind !== 'walk') return [];
  c.progress = Math.min(step.count!, c.progress + metres);
  return c.progress >= step.count! ? completeStep(s, now) : [];
}

/** A normal fight was won (story fights and zone waves complete their own steps). */
export function storyOnBattleWon(s: GameState, now = Date.now()): string[] {
  const c = s.campaign;
  const step = currentStep(s);
  if (!c.started || step?.kind !== 'defeat') return [];
  c.progress += 1;
  if (c.progress >= step.count!) return completeStep(s, now);
  return [`📣 ${step.title}: ${c.progress}/${step.count}.`];
}

/** In range of the story place of a fight step. */
export function storyFightReady(s: GameState, pos: { lat: number; lon: number } | null): boolean {
  const c = s.campaign;
  return currentStep(s)?.kind === 'fight' && c.started && !!c.place && !!pos && distance(pos, c.place) <= STORY_RANGE + 10;
}

/** The mini-boss of a fight step, with escorts when there are companions (like a zone wave). */
export function storyFightSpecs(s: GameState): EnemySpec[] {
  const step = currentStep(s)!;
  const lvl = s.player.level;
  const size = Math.min(3, 1 + s.companions.length);
  const escorts = Array.from({ length: size - 1 }, () => ({ id: pick(enemiesForLevel(lvl)), level: Math.max(1, lvl - 1) }));
  return [{ id: step.enemies![0], level: lvl }, ...escorts];
}

/** Waves of a story zone: regular enemies of the player's band, the act boss in the last one. */
export function storyZoneWave(s: GameState, wave: number): EnemySpec[] {
  const step = currentStep(s);
  const lvl = s.player.level;
  const waves = step?.waves ?? 3;
  const at = (bonus: number) => Math.max(1, Math.min(MAX_LEVEL, lvl + bonus + pick([-1, 0, 0, 0, 1])));
  const size = Math.min(3, 1 + s.companions.length + (lvl >= 5 ? 1 : 0));
  const pool = enemiesForLevel(lvl);
  if (wave < waves - 1 || !step?.enemies?.length) return Array.from({ length: size }, () => ({ id: pick(pool), level: at(0) }));
  const escorts = Array.from({ length: size - 1 }, () => ({ id: pick(pool), level: at(-1) }));
  return [{ id: step.enemies[0], level: lvl }, ...escorts];
}

export function storyZoneWaves(s: GameState): number {
  return currentStep(s)?.waves ?? 3;
}

// ---------- completion ----------

/** The current step is done: small reward, outro to read, next step from tomorrow. */
export function completeStep(s: GameState, now = Date.now()): string[] {
  const c = s.campaign;
  const act = currentAct(s);
  const step = currentStep(s);
  if (!act || !step || !c.started) return [];
  const lvl = s.player.level;
  const coins = income(STEP_REWARD.coinsBase + STEP_REWARD.coinsPerLevel * lvl);
  const xp = STEP_REWARD.xpPerLevel * lvl;
  s.coins += coins;
  noteCoins(s, coins);
  const msgs = [`📣 Story step done: ${step.title}. +${coins} coins, +${xp} XP.`];
  for (const ch of party(s)) msgs.push(...gainXp(ch, xp));
  msgs.push(...baseShareXp(s, xp));
  const last = c.step === act.steps.length - 1;
  const today = stepsDoneToday(s, now) + 1;
  c.doneToday = today;
  c.lastDoneDay = localDay(now);
  c.started = false;
  c.progress = 0;
  c.visited = [];
  c.place = null;
  c.zone = null;
  c.step += 1;
  if (last) {
    c.pendingChoice = c.act;
    c.unread = { title: step.title, lines: act.bossLines };
  } else {
    const next = act.steps[c.step].title;
    c.unread = {
      title: `✔ ${step.title}`,
      lines: today >= STEPS_PER_DAY
        ? [...step.outro, ...act.pause, `Next: ${next}, from tomorrow.`]
        : [...step.outro, `Next: ${next}. You can take it on today.`],
    };
  }
  addLog(s, msgs[0]);
  return msgs;
}

/** End of an act: spare the boss (unique companion) or take their One of a Kind item. Act XP either way. */
export function chooseEnding(s: GameState, choice: 'spare' | 'item'): string[] {
  const c = s.campaign;
  if (c.pendingChoice === null) return [];
  const act = ACTS[c.pendingChoice];
  const msgs: string[] = [];
  if (choice === 'spare') {
    const comp = createUnique(act.spare.unique, s.player.level);
    if (s.companions.length < maxCompanions(s)) {
      s.companions.push(comp);
      msgs.push(`${comp.name} joined the party.`);
    } else {
      s.reserve.push(comp);
      msgs.push(`${comp.name} waits at your Base (party full).${s.base ? '' : ' Set up a Base to swap them in.'}`);
    }
    msgs.unshift(act.spare.answer);
  } else {
    const g = makeGear(act.item.id, 'unique', s.player.level, act.item.affixes as AffixId[]);
    s.gear.push(g); // never sold on the spot, even with a full bag
    msgs.unshift(act.item.answer, `Got: ${ITEMS[act.item.id].name} (One of a Kind).`);
  }
  const xp = act.xpPerLevel * s.player.level;
  msgs.push(`${act.title} complete! +${xp} XP.`);
  for (const ch of party(s)) msgs.push(...gainXp(ch, xp));
  msgs.push(...baseShareXp(s, xp));
  c.choices[c.pendingChoice] = choice;
  c.pendingChoice = null;
  c.act += 1;
  c.step = 0;
  const next = ACTS[c.act];
  c.unread = {
    title: act.title,
    lines: [msgs[0], next ? `${next.title} opens at level ${next.minLevel}.` : 'To be continued: the next act is still being written.'],
  };
  addLog(s, `📣 ${act.title} complete (${choice === 'spare' ? `spared ${UNIQUES[act.spare.unique].name}` : `took ${ITEMS[act.item.id].name}`}).`);
  return msgs;
}

/**
 * The Base moved: every story place is picked again around the new Base, and the current step
 * starts over (decided 19/12). It doesn't use up the day's step.
 */
export function storyOnBaseMoved(s: GameState): void {
  const c = s.campaign;
  if (!c.started) return;
  c.progress = 0;
  c.visited = [];
  c.place = null;
  c.zone = null;
}

/** Ids of companions storable at the Base (the player can't be). */
export function depotFull(s: GameState): boolean {
  return s.reserve.length >= COMPANION_DEPOT;
}
