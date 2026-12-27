import type { EnemySpec } from './combat';
import { addLog } from './state';
import type { GameState, PlaceType, Poi, Quest, Spawn, TutorialState, Zone } from './types';
import { distance, pick, rand, uid } from './util';
import { knownOffStreet, reachablePoint, spotNear } from './roads';
import { localDay } from './walk';

/**
 * Guided tutorial before Act I (user, 19/12): first fight, then places (Tavern: rest, a free companion,
 * a side quest), a shop, and a practice Hostile Zone. Real places are used when they are close;
 * otherwise tutorial places appear near the player and go away when their part is over.
 * Act I opens when it ends. Old saves skip it.
 */

export type GuideStep = 'fight' | 'tavern' | 'recruit' | 'quest' | 'shop' | 'zone' | 'base';
/** 'base' (user, 20/12): the tutorial ends when the Base is set up, so Act I's places are around it. */
export const GUIDE_STEPS: GuideStep[] = ['fight', 'tavern', 'recruit', 'quest', 'shop', 'zone', 'base'];

export const GUIDE = {
  firstEnemyDist: 60,
  questEnemyDist: 50,
  /** A real place this close is used; otherwise a tutorial place appears. */
  realPlaceDist: 250,
  fakePlaceDist: [80, 120] as [number, number],
  zoneDist: 150,
  zoneWaves: 2,
  /** Retry delay of the practice zone after leaving or losing (real zones: 30 min). */
  zoneRetryMs: 60_000,
  quest: { coins: 30, xp: 25 },
};

const SHOP_TYPES: PlaceType[] = ['alchemist', 'emporium', 'armorer'];

export function newTutorial(done = false): TutorialState {
  return { step: 0, done, places: [], tavernId: null, shopId: null, spawnId: null, zone: null, questDone: false, shopVisited: false, unread: null };
}

export function guideStep(s: GameState): GuideStep | null {
  return s.tutorial.done ? null : GUIDE_STEPS[s.tutorial.step] ?? null;
}

function placeName(s: GameState, id: string | null): string {
  const p = id ? s.tutorial.places.find((x) => x.id === id) : undefined;
  return p?.name ?? 'the place marked with ❗';
}

/** What to do now, one line (HUD chip and tutorial panel). */
export function guideObjective(s: GameState, pois: Poi[] = []): string {
  const t = s.tutorial;
  const name = (id: string | null) => pois.find((p) => p.id === id)?.name ?? placeName(s, id);
  switch (guideStep(s)) {
    case 'fight': return 'Walk within 40 m of the enemy nearby and tap it.';
    case 'tavern': return t.tavernId ? `Walk to ${name(t.tavernId)} (❗).` : 'Looking for a Tavern nearby…';
    case 'recruit': return 'In the Tavern, recruit the companion under "Companions for hire".';
    case 'quest': return s.quests.some((q) => q.tutorial && q.done)
      ? 'Hand in the quest at a Tavern or Guild.'
      : s.quests.some((q) => q.tutorial) ? 'Defeat an enemy for your quest.' : 'Accept the quest on the Tavern\'s board.';
    case 'shop': return t.shopVisited ? 'Look at what the shop sells, then walk away from it to go on.' : t.shopId ? `Walk to ${name(t.shopId)} (❗).` : 'Looking for a shop nearby…';
    case 'zone': return 'Clear the practice Hostile Zone ☠️ nearby.';
    case 'base': return 'At home (or where you spend most time): ☰ Menu → Base → "Set up Base here".';
    default: return '';
  }
}

/** Queue a card: it never replaces one that has not been read yet. */
/** Inside the tutorial's own place: what to do there now, or null. */
export function guidePlaceHint(s: GameState, poiId: string): string | null {
  const t = s.tutorial;
  const step = guideStep(s);
  if (!step) return null;
  if (poiId === t.tavernId) {
    if (step === 'tavern' || step === 'recruit') {
      return s.companions.length ? null : 'Someone here wants to join you, free this once. Scroll down to "Companions for hire", tap them, then tap Recruit. ' +
        'Resting (top of this panel) gives back Dignity, Caffeine and Patience for coins.';
    }
    if (step === 'quest') {
      const q = s.quests.find((x) => x.tutorial);
      if (!q) return 'Take a job: accept the "Practice Job" on the quest board below.';
      if (!q.done) return 'Job taken. Close this panel, walk to the enemy marked on the map (about 50 m away), tap it within 40 m and win. Then come back.';
      return 'Job done: tap "Hand in" below to collect the reward.';
    }
  }
  if (poiId === t.shopId && step === 'shop') {
    return 'Have a look at what this shop sells (you can also sell spare equipment). Then just walk away from the shop: the next lesson starts when you leave.';
  }
  return null;
}

function card(s: GameState, title: string, text: string): void {
  const t = s.tutorial;
  if (!t.unread) t.unread = { title, text };
  else (t.queue ??= []).push({ title, text });
}

/** The card was read: the next queued one (if any) is up. */
export function guideCardRead(s: GameState): void {
  const t = s.tutorial;
  if (t.unread) t.last = t.unread;
  t.unread = t.queue?.shift() ?? null;
}

function advance(s: GameState): void {
  s.tutorial.step += 1;
  addLog(s, `🎓 Tutorial: ${guideStep(s) ?? 'done'}.`);
}

/** Marks a tutorial thing as checked against the walkable ways (it was placed on one). */
function markChecked(s: GameState, id: string, onWay: boolean): void {
  if (onWay) (s.tutorial.checked ??= []).push(id);
}

/** Tutorial enemies, places and zone go on streets and paths (user, 22/12: the Practice Pub was in a field). */
function staticSpawn(s: GameState, at: { lat: number; lon: number }, dist: number, enemies: EnemySpec[]): Spawn {
  const { onWay, ...p } = spotNear(at, dist - 10, dist + 10, rand);
  const sp: Spawn = { id: uid('tut'), ...p, enemies, expires: Number.MAX_SAFE_INTEGER, tutorial: true };
  s.spawns.push(sp);
  markChecked(s, sp.id, onWay);
  return sp;
}

function fakePlace(s: GameState, at: { lat: number; lon: number }, type: PlaceType, name: string, kind: string): Poi {
  const [lo, hi] = GUIDE.fakePlaceDist;
  const { onWay, ...at2 } = spotNear(at, lo, hi, rand);
  const p: Poi = { id: uid('tutplace'), name, type, kind, ...at2, fake: true };
  s.tutorial.places.push(p);
  markChecked(s, p.id, onWay);
  return p;
}

function nearestReal(pois: Poi[], at: { lat: number; lon: number }, types: PlaceType[], rejected: string[] = []): Poi | undefined {
  return pois
    .filter((p) => types.includes(p.type) && distance(at, p) <= GUIDE.realPlaceDist && !rejected.includes(p.id) && !knownOffStreet(p))
    .sort((a, b) => distance(at, a) - distance(at, b))[0];
}

/**
 * Tutorial things placed before the ways around them were known: once they are, each is moved onto
 * the nearest street or path, or somewhere else near the player if none is close. True if any moved.
 */
function checkPlacement(s: GameState, pos: { lat: number; lon: number }): boolean {
  const t = s.tutorial;
  const done = (t.checked ??= []);
  let moved = false;
  const check = (id: string, thing: { lat: number; lon: number }, min: number, max: number) => {
    if (done.includes(id)) return;
    const to = reachablePoint(thing, () => spotNear(pos, min, max, rand, thing));
    if (!to) return;
    done.push(id);
    if (to.lat === thing.lat && to.lon === thing.lon) return;
    thing.lat = to.lat;
    thing.lon = to.lon;
    moved = true;
  };
  const [lo, hi] = GUIDE.fakePlaceDist;
  for (const p of t.places) check(p.id, p, lo, hi);
  for (const sp of s.spawns) if (sp.tutorial) check(sp.id, sp, 40, 70);
  if (t.zone && t.zone.wave === 0 && !t.zone.cleared) check(t.zone.id, t.zone, GUIDE.zoneDist - 25, GUIDE.zoneDist + 25);
  return moved;
}

type GuideObjective = 'enemy' | 'tavern' | 'shop' | 'zone';

/** What the tutorial asks to reach right now, if it is something placed on the map. */
export function guideObjectiveKind(s: GameState): GuideObjective | null {
  const t = s.tutorial;
  switch (guideStep(s)) {
    case 'fight': return t.spawnId ? 'enemy' : null;
    case 'tavern':
    case 'recruit': return t.tavernId ? 'tavern' : null;
    case 'quest': {
      const q = s.quests.find((x) => x.tutorial);
      if (q && !q.done && t.spawnId) return 'enemy';
      return t.tavernId ? 'tavern' : null;
    }
    case 'shop': return t.shopId && !t.shopVisited ? 'shop' : null;
    case 'zone': return t.zone && t.zone.wave === 0 && !t.zone.cleared ? 'zone' : null;
    default: return null;
  }
}

/** "Not reachable" can be used on the tutorial's current objective: once a day each (user, 22/12). */
export function canReportGuide(s: GameState, now = Date.now()): boolean {
  const k = guideObjectiveKind(s);
  return !!k && s.tutorial.reported?.[k] !== localDay(now);
}

/**
 * The player can't reach the tutorial's current objective: it moves somewhere else nearby (not
 * necessarily closer). A real place is swapped for another real one, or a tutorial place.
 * Returns the new name, or null if nothing changed.
 */
export function guideReportUnreachable(s: GameState, pos: { lat: number; lon: number } | null, pois: Poi[], now = Date.now()): string | null {
  const t = s.tutorial;
  const k = guideObjectiveKind(s);
  if (!k || !pos || !canReportGuide(s, now)) return null;
  let name: string | null = null;
  const [lo, hi] = GUIDE.fakePlaceDist;
  const movePlace = (id: string, type: PlaceType, types: PlaceType[], fakeName: string, kind: string): string => {
    const fake = t.places.find((p) => p.id === id);
    if (fake) {
      const { onWay, ...to } = spotNear(pos, lo, hi, rand, fake);
      Object.assign(fake, to);
      t.checked = (t.checked ?? []).filter((x) => x !== id);
      markChecked(s, id, onWay);
      name = fake.name;
      return id;
    }
    (t.rejected ??= []).push(id);
    const real = nearestReal(pois, pos, types, t.rejected);
    const p = real ?? fakePlace(s, pos, type, fakeName, kind);
    name = p.name;
    return p.id;
  };
  if (k === 'enemy') {
    const sp = s.spawns.find((x) => x.id === t.spawnId);
    if (!sp) return null;
    const { onWay, ...to } = spotNear(pos, 40, 70, rand, sp);
    Object.assign(sp, to);
    t.checked = (t.checked ?? []).filter((x) => x !== sp.id);
    markChecked(s, sp.id, onWay);
    name = 'the enemy';
  } else if (k === 'tavern') {
    t.tavernId = movePlace(t.tavernId!, 'tavern', ['tavern'], 'The Practice Pub', 'Pub');
  } else if (k === 'shop') {
    t.shopId = movePlace(t.shopId!, 'emporium', SHOP_TYPES, 'Practice Mini Market', 'Convenience store');
  } else {
    const z = t.zone!;
    const { onWay, ...to } = spotNear(pos, GUIDE.zoneDist - 25, GUIDE.zoneDist + 25, rand, z);
    Object.assign(z, to);
    t.checked = (t.checked ?? []).filter((x) => x !== z.id);
    markChecked(s, z.id, onWay);
    name = z.name;
  }
  (t.reported ??= {})[k] = localDay(now);
  addLog(s, `🎓 Tutorial objective moved: ${name}.`);
  return name;
}

function removePlace(s: GameState, id: string | null): void {
  if (!id) return;
  const had = s.tutorial.places.length;
  s.tutorial.places = s.tutorial.places.filter((p) => p.id !== id);
  if (s.tutorial.places.length !== had) addLog(s, '🎓 The tutorial place packs up and leaves.');
}

/**
 * Keeps the tutorial going: sets up what the current step needs (enemy, places, zone) and checks the
 * steps that finish by themselves. Returns true when something changed. Cards go to `tutorial.unread`.
 */
export function guideTick(
  s: GameState,
  pos: { lat: number; lon: number } | null,
  pois: Poi[],
  inRange: Set<string>,
  poisReady: boolean,
): boolean {
  const t = s.tutorial;
  if (t.done || !pos) return false;
  const hasSpawn = (id: string | null) => !!id && s.spawns.some((sp) => sp.id === id);
  if (checkPlacement(s, pos)) return true;
  switch (guideStep(s)) {
    case 'fight':
      if (hasSpawn(t.spawnId)) return false;
      t.spawnId = staticSpawn(s, pos, GUIDE.firstEnemyDist, [{ id: 'pigeon', level: 1 }]).id;
      if (!t.unread) {
        card(s, '🗺️ Welcome to the streets',
          'Everything here is real: you move by walking. An enemy is waiting about 60 m from you, and it won\'t run away. ' +
          'Walk within 40 m and tap it to fight. Dignity 🎩 is your health; Caffeine ☕ and Patience 🧘 pay for abilities.');
      }
      return true;
    case 'tavern': {
      if (!t.tavernId) {
        if (!poisReady) return false;
        const real = nearestReal(pois, pos, ['tavern'], t.rejected);
        t.tavernId = (real ?? fakePlace(s, pos, 'tavern', 'The Practice Pub', 'Pub')).id;
        return true;
      }
      if (inRange.has(t.tavernId)) {
        advance(s);
        card(s, '🍺 A Tavern',
          'Real bars and restaurants are Taverns. Rest here to get Dignity, Caffeine and Patience back: it costs coins ' +
          '(broke? there\'s always tap water). Taverns also have jobs and people looking for work. ' +
          'Someone here wants to join you, free this once: recruit them under "Companions for hire".');
        return true;
      }
      return false;
    }
    case 'recruit':
      if (s.companions.length > 0) {
        advance(s);
        card(s, '👥 Your first companion',
          'Companions fight beside you and level up with you; spend their points in Party. ' +
          'Now take a job: accept the quest on the Tavern\'s board, defeat an enemy, then hand the quest in at a Tavern or Guild.');
        return true;
      }
      return false;
    case 'quest': {
      if (t.questDone) {
        if (t.places.some((p) => p.id === t.tavernId)) removePlace(s, t.tavernId);
        advance(s);
        card(s, '📜 Quests',
          'Quests pay coins and XP, and once in a while they promise gear or a companion. You can carry up to 3 quests at a time. ' +
          'Next, shopping: walk to the shop marked with ❗. Shops sell consumables and gear, and buy what you don\'t need.');
        return true;
      }
      const said = (t.said ??= []);
      const q = s.quests.find((x) => x.tutorial && !x.done);
      if (q && !hasSpawn(t.spawnId)) {
        t.spawnId = staticSpawn(s, pos, GUIDE.questEnemyDist, [{ id: 'pigeon', level: Math.max(1, s.player.level - 1) }]).id;
        if (!said.includes('questTaken')) {
          said.push('questTaken');
          card(s, '📜 Job accepted',
            'Active quests are listed in 📜 Quests. This one asks for one win: an enemy is waiting about 50 m from you. ' +
            'Walk within 40 m, tap it and beat it. Then come back here to collect the reward.');
        }
        return true;
      }
      if (s.quests.some((x) => x.tutorial && x.done) && !said.includes('questReady')) {
        said.push('questReady');
        card(s, '✅ Job done',
          `Now hand it in: walk back to ${pois.find((p) => p.id === t.tavernId)?.name ?? placeName(s, t.tavernId)} (marked with ❗; any Tavern or Guild works) and tap "Hand in" in its panel.`);
        return true;
      }
      return false;
    }
    case 'shop': {
      if (!t.shopId) {
        if (!poisReady) return false;
        const real = nearestReal(pois, pos, SHOP_TYPES, t.rejected);
        t.shopId = (real ?? fakePlace(s, pos, 'emporium', 'Practice Mini Market', 'Convenience store')).id;
        return true;
      }
      if (!t.shopVisited && inRange.has(t.shopId)) {
        t.shopVisited = true;
        card(s, '🛒 Shops',
          'Pharmacies sell medicine, mini markets snacks and drinks, Armorers weapons and accessories (new stock every day). ' +
          'You can sell spare equipment here too. Have a look, then walk on.');
        return true;
      }
      if (t.shopVisited && !inRange.has(t.shopId)) {
        removePlace(s, t.shopId);
        advance(s);
        t.zone = makeZone(pos);
        card(s, '☠️ Hostile Zones',
          'Next lesson. A few Hostile Zones appear every day, hidden until you walk within 200 m: fights in a row with no rest, ' +
          'a boss, then a chest. A practice zone is set up about 150 m away, easier than the real ones (2 waves). Heal up first.');
        return true;
      }
      return false;
    }
    case 'zone':
      if (!t.zone) {
        t.zone = makeZone(pos);
        return true;
      }
      return false;
    case 'base':
      if (s.base) {
        finishGuide(s);
        return true;
      }
      return false;
    default:
      return false;
  }
}

function makeZone(pos: { lat: number; lon: number }): Zone {
  const { onWay: _onWay, ...p } = spotNear(pos, GUIDE.zoneDist - 25, GUIDE.zoneDist + 25, rand);
  return { id: 'tutorial-zone', name: 'Practice Zone: The Pigeon Plaza', theme: 'park', place: undefined, ...p, found: true, wave: 0, cleared: false, tutorial: true };
}

/** Practice zone waves: one regular enemy, then a lone, low-level zone boss. */
export function guideZoneWave(s: GameState, wave: number): EnemySpec[] {
  const lvl = Math.max(1, s.player.level - 1);
  if (wave < GUIDE.zoneWaves - 1) return [{ id: pick(['pigeon', 'scooter', 'leafBlower']), level: lvl }];
  return [{ id: 'pigeonDon', level: 1 }];
}

/** A won fight: the first one ends step one. */
export function guideOnBattleWon(s: GameState, spawnId?: string): void {
  const t = s.tutorial;
  if (guideStep(s) === 'fight' && spawnId && spawnId === t.spawnId) {
    t.spawnId = null;
    advance(s);
    card(s, '⚔️ First win!',
      'Fights give XP and coins. Enemies keep roaming the map: tap them when you are within 40 m. ' +
      'Real places become game places when you stand next to them. Walk to the Tavern marked with ❗.');
  }
}

/** The practice zone was cleared: last step, the Base (or the end, if there is one already). */
export function guideOnZoneCleared(s: GameState): void {
  const t = s.tutorial;
  t.zone = null;
  if (guideStep(s) === 'zone') advance(s);
  if (s.base) return finishGuide(s);
  card(s, '🛋️ Last step: your Base',
    'Every hero needs a home. Your Base is where you rest for much less than at a Tavern, store up to 100 pieces of equipment ' +
    'and keep the companions you are not using. The main story happens within 1 km of it, so put it at home or wherever you spend most time. ' +
    'When you are there: ☰ Menu → Base → "Set up Base here" (free the first time). You can move it once a week for a small fee.');
}

/** Tutorial over: Act I opens. */
function finishGuide(s: GameState): void {
  const t = s.tutorial;
  t.zone = null;
  t.done = true;
  // Its own cards covered these tips.
  for (const id of ['welcome', 'zones']) if (!s.tips.includes(id)) s.tips.push(id);
  addLog(s, '🎓 Tutorial complete.');
  card(s, '🎓 Tutorial complete',
    'The streets are yours. Something is off in the neighbourhood, though: signs everywhere say OUT OF ORDER. ' +
    'The main story is open: 📜 Quests → Story (two steps a day).');
}

/** First Base set up: what it is for (shown as a card, also after the tutorial). */
export function guideOnBaseSetUp(s: GameState): void {
  if (guideStep(s) === 'base') {
    card(s, '🛋️ Base set up',
      'Welcome home. Tap the 🛋️ marker when you are here to rest cheaply, store equipment or swap companions. ' +
      'You can move it once a week (resets Sunday night) for a small fee: the story\'s places move with it.');
    finishGuide(s);
    return;
  }
  card(s, '🛋️ Your Base',
    'Rest here for much less than at a Tavern. Store up to 100 pieces of equipment, safe from everything, and keep companions you are not using. ' +
    'You can move the Base once a week (resets Sunday night) for a small fee: the story\'s places move with it.');
}

/** Tavern offer patches while the tutorial is at that Tavern: a free companion, then the practice quest. */
export function guideTavernExtras(s: GameState, poiId: string): { freeCompanion: boolean; quest: Quest | null } {
  const step = guideStep(s);
  if (!step || poiId !== s.tutorial.tavernId) return { freeCompanion: false, quest: null };
  const freeCompanion = (step === 'tavern' || step === 'recruit') && s.companions.length === 0;
  const wantQuest = step === 'quest' && !s.tutorial.questDone && !s.quests.some((q) => q.tutorial);
  const quest: Quest | null = wantQuest
    ? {
        id: uid('q'), kind: 'bounty', title: 'Practice Job', done: false, tutorial: true,
        text: 'A pigeon keeps stealing croissants from the terrace. Defeat 1 enemy, then come back.',
        rewardCoins: GUIDE.quest.coins, rewardXp: GUIDE.quest.xp, count: 1, progress: 0,
      }
    : null;
  return { freeCompanion, quest };
}

/** Skip the rest of the tutorial (tutorial places and enemies go away). */
export function skipGuide(s: GameState): void {
  s.spawns = s.spawns.filter((sp) => !sp.tutorial);
  s.tutorial = newTutorial(true);
  addLog(s, '🎓 Tutorial skipped.');
}

export function guideOnQuestTurnedIn(s: GameState): void {
  if (s.tutorial) s.tutorial.questDone = true;
}

export function guidePlaceIds(s: GameState): Set<string> {
  const t = s.tutorial;
  const out = new Set<string>();
  const step = guideStep(s);
  if (step === 'tavern' && t.tavernId) out.add(t.tavernId);
  if (step === 'quest' && t.tavernId && s.quests.some((q) => q.tutorial && q.done)) out.add(t.tavernId);
  if (step === 'shop' && t.shopId && !t.shopVisited) out.add(t.shopId);
  return out;
}
