import { describe, expect, it } from 'vitest';
import {
  autoStartStory, checkStoryPlace, nextStoryCard, chooseEnding, completeStep, pauseLines, reportPlaceUnreachable, canReportPlace, currentStep, pickStoryPlace, startStep, storyFightReady, storyFightSpecs,
  resetStoryDay, stepsDoneToday, storyOnBattleWon, storyOnVisit, storyOnWalked, storyStatus, storyZoneWave,
} from '../../src/campaign';
import { placeBase, storeCompanion, swapCompanion, takeCompanion } from '../../src/base';
import { autoSpend } from '../../src/build';
import { createCharacter, gainXp, maxStats, xpToNext } from '../../src/character';
import { startBattle } from '../../src/combat';
import { ACTS } from '../../src/data/campaign';
import { trackTarget } from '../../src/tracking';
import { localDay } from '../../src/walk';
import { ENEMIES, REGULAR_ENEMY_IDS, ZONE_BOSS_IDS } from '../../src/data/enemies';
import { makeGear } from '../../src/gear';
import { exportText, readSave } from '../../src/saves';

function deserialize(text: string) {
  const res = readSave(text);
  if (res.outcome !== 'ok') throw new Error(`readSave failed: ${res.outcome}`);
  return res.state;
}
const serialize = (s: Parameters<typeof exportText>[0]) => exportText(s, null);
import { COMPANION_DEPOT, newGame } from '../../src/state';
import type { GameState, Poi } from '../../src/types';
import { distance, offset } from '../../src/util';
import { findZone, updateZones } from '../../src/zones';
import { autoplay } from '../bot';
import { RoadIndex } from '../../src/roads';

const HOME = { lat: 45.4642, lon: 9.19 };
const DAY1 = new Date(2026, 11, 21, 10, 0).getTime();
const DAY = 24 * 3600 * 1000;
const poi = (id: string, type: Poi['type'], n: number, e: number): Poi => ({ id, name: id, type, ...offset(HOME, n, e) });
const POIS: Poi[] = [
  poi('guildNear', 'guild', 30, 0),
  poi('guildFar', 'guild', 400, 0),
  poi('guildTooFar', 'guild', 3000, 0),
  poi('bar', 'tavern', -300, 100),
  poi('stop', 'travel', 0, 350),
  poi('shop', 'emporium', 200, -200),
  poi('pharma', 'alchemist', -150, -150),
];

function game(level = 2): GameState {
  const s = newGame('T', 'barbarian');
  s.tutorial.done = true;
  while (s.player.level < level) gainXp(s.player, xpToNext(s.player.level));
  placeBase(s, HOME, DAY1 - 5 * DAY);
  return s;
}
const ctx = { pos: HOME, pois: POIS };

/** Plays the current step to its end (whatever its kind). */
function finishStep(s: GameState, now: number): void {
  s.campaign.unread = null; // the player read the previous cards
  s.campaign.queue = [];
  const step = currentStep(s)!;
  switch (step.kind) {
    case 'visit': storyOnVisit(s, POIS.find((p) => p.id === s.campaign.place!.poiId)!, now); break;
    case 'errands': for (const p of POIS) storyOnVisit(s, p, now); break;
    case 'walk': storyOnWalked(s, step.count!, now); break;
    case 'defeat': for (let i = 0; i < step.count!; i++) storyOnBattleWon(s, now); break;
    default: completeStep(s, now);
  }
}

describe('campaign', () => {
  it('Act I has 6 steps, opens after the tutorial, unique bosses', () => {
    expect(ACTS[0].steps).toHaveLength(6);
    expect(ACTS[0].minLevel).toBe(1);
    for (const id of ['signGuy', 'committeeChair']) {
      expect(ENEMIES[id].story).toBe(true);
      expect(REGULAR_ENEMY_IDS).not.toContain(id);
      expect(ZONE_BOSS_IDS).not.toContain(id);
    }
  });

  it('needs the tutorial done, then two steps per day', () => {
    const low = game(1);
    low.tutorial.done = false;
    expect(storyStatus(low, DAY1).kind).toBe('tutorial');
    const s = game(2);
    expect(storyStatus(s, DAY1).kind).toBe('ready');
    expect(startStep(s, ctx, 1, DAY1)).toBe(true);
    expect(s.campaign.replies.act0).toBe(1);
    expect(storyStatus(s, DAY1).kind).toBe('active');
    finishStep(s, DAY1);
    expect(s.campaign.step).toBe(1);
    expect(s.campaign.unread?.lines.length).toBeGreaterThan(1);
    expect(s.campaign.unread?.lines.join(' ')).not.toContain(ACTS[0].pause[0]);
    // second step the same day is fine, then the in-story pause
    expect(storyStatus(s, DAY1 + 1800_000).kind).toBe('ready');
    expect(startStep(s, ctx, undefined, DAY1 + 1800_000)).toBe(true);
    finishStep(s, DAY1 + 1800_000);
    expect(s.campaign.step).toBe(2);
    expect(s.campaign.queue!.at(-1)!.lines).toContain(ACTS[0].steps[1].pause![0]); // the step's own reason, last card
    expect(storyStatus(s, DAY1 + 3600_000).kind).toBe('tomorrow');
    expect(startStep(s, ctx, undefined, DAY1 + 3600_000)).toBe(false);
    expect(storyStatus(s, DAY1 + DAY).kind).toBe('ready');
  });

  it('story places are around the Base, preferred kind first, never too far', () => {
    const s = game();
    startStep(s, { pos: offset(HOME, 5000, 0), pois: POIS }, 0, DAY1);
    const place = s.campaign.place!;
    expect(place.poiId).toBe('guildFar'); // guild within 1 km, not right on the doorstep
    // fallback kind, then anything, then a spot
    expect(pickStoryPlace(HOME, POIS.filter((p) => p.type !== 'guild'), 'guild', 'tavern').poiId).toBe('bar');
    expect(pickStoryPlace(HOME, [POIS[4]], 'guild', 'tavern').poiId).toBe('stop');
    const spot = pickStoryPlace(HOME, [], 'guild', 'tavern');
    expect(spot.poiId).toBeUndefined();
    expect(distance(HOME, spot)).toBeGreaterThan(200);
    expect(distance(HOME, spot)).toBeLessThan(650);
  });

  it('errands count different kinds; walking and fights count only while the step is on', () => {
    const s = game();
    storyOnWalked(s, 5000, DAY1);
    expect(s.campaign.progress).toBe(0);
    startStep(s, ctx, 0, DAY1);
    finishStep(s, DAY1);
    startStep(s, ctx, undefined, DAY1 + DAY);
    expect(currentStep(s)!.kind).toBe('errands');
    storyOnVisit(s, POIS[0], DAY1 + DAY);
    storyOnVisit(s, POIS[1], DAY1 + DAY); // same kind: no progress
    expect(s.campaign.visited).toEqual(['guild']);
    storyOnVisit(s, POIS[3], DAY1 + DAY);
    storyOnVisit(s, POIS[4], DAY1 + DAY);
    expect(s.campaign.step).toBe(2);
  });

  it('moving the Base re-picks places and restarts the step, without using the day', () => {
    const s = game();
    s.coins = 10_000;
    startStep(s, ctx, 0, DAY1);
    finishStep(s, DAY1);
    startStep(s, ctx, undefined, DAY1 + DAY);
    storyOnVisit(s, POIS[0], DAY1 + DAY);
    expect(s.campaign.visited.length).toBe(1);
    const far = offset(HOME, 0, 50_000);
    expect(placeBase(s, far, DAY1 + DAY).ok).toBe(true);
    expect(s.campaign.visited).toEqual([]);
    expect(s.campaign.started).toBe(true);
    expect(storyStatus(s, DAY1 + DAY).kind).toBe('active');
  });

  it('a fight step needs its place; a zone step replaces the daily zone of its cell', () => {
    const s = game(5);
    let t = DAY1;
    for (let i = 0; i < 4; i++, t += DAY) {
      startStep(s, ctx, 0, t);
      finishStep(s, t);
    }
    startStep(s, ctx, undefined, t);
    expect(currentStep(s)!.kind).toBe('fight');
    expect(s.campaign.place?.poiId).toBe('stop');
    expect(storyFightReady(s, HOME)).toBe(false);
    expect(storyFightReady(s, s.campaign.place)).toBe(true);
    expect(storyFightSpecs(s)[0].id).toBe('signGuy');
    completeStep(s, t);
    t += DAY;
    startStep(s, ctx, undefined, t);
    const z = s.campaign.zone!;
    expect(z.story).toBe(true);
    expect(findZone(s, z.id)).toBe(z);
    expect(s.campaign.place?.poiId).toBe('bar');
    expect(storyZoneWave(s, 2)[0].id).toBe('committeeChair');
    expect(storyZoneWave(s, 0).every((e) => !ENEMIES[e.id].boss)).toBe(true);
    // a daily zone in the same cell goes away
    s.zones = { day: '', cells: [], list: [] };
    updateZones(s, z, POIS, true, t);
    expect(s.zones.list.every((x) => Math.abs(x.lat - z.lat) > 1e-9 || x.story)).toBe(true);
    completeStep(s, t);
    expect(s.campaign.pendingChoice).toBe(0);
    expect(storyStatus(s, t + 2 * DAY).kind).toBe('choice');
  });

  it('sparing the boss gives a unique companion with a fixed path; else the One of a Kind item', () => {
    const play = (choice: 'spare' | 'item') => {
      const s = game(6);
      s.campaign.pendingChoice = 0;
      s.campaign.step = 6;
      chooseEnding(s, choice);
      expect(s.campaign.act).toBe(1);
      expect(s.campaign.choices[0]).toBe(choice);
      return s;
    };
    const s = play('spare');
    const chair = s.companions.find((c) => c.unique === 'committeeChair')!;
    expect(chair).toBeTruthy();
    expect(chair.talents).toEqual(['pointOfOrder', 'motionCarried']);
    expect(chair.statPoints).toBe(0);
    const bur = chair.attrs.bureaucratese;
    while (chair.level < 10) gainXp(chair, xpToNext(chair.level));
    expect(chair.attrs.bureaucratese).toBe(bur + (10 - 6));
    expect(chair.talents).toContain('readMinutes');
    expect(chair.statPoints + chair.talentPoints).toBe(0);
    autoSpend(chair); // never touches the fixed path
    expect(chair.attrs.bureaucratese).toBe(bur + 4);
    expect(s.gear.some((g) => g.base === 'chairBell')).toBe(false);

    const t = play('item');
    expect(t.companions.length).toBe(0);
    const bell = t.gear.find((g) => g.base === 'chairBell')!;
    expect(bell.rarity).toBe('unique');
    expect(bell.affixes).toHaveLength(3);
  });

  it('spared boss goes to the Base when the party is full; depot holds 10 on top of the party', () => {
    const s = game(6);
    s.companions = [createCharacter('A', 'bard', 6), createCharacter('B', 'rogue', 6)];
    s.campaign.pendingChoice = 0;
    chooseEnding(s, 'spare');
    expect(s.reserve.map((c) => c.unique)).toEqual(['committeeChair']);
    const chair = s.reserve[0];
    expect(swapCompanion(s, s.companions[0], chair)).toBe(true);
    expect(s.companions).toContain(chair);
    expect(s.reserve.map((c) => c.name)).toEqual(['A']);
    expect(takeCompanion(s, s.reserve[0])).toBe(false); // party full
    expect(storeCompanion(s, chair)).toBe(true);
    expect(takeCompanion(s, chair)).toBe(true);
    s.reserve = Array.from({ length: COMPANION_DEPOT }, (_, i) => createCharacter(`R${i}`, 'cleric', 1));
    expect(storeCompanion(s, chair)).toBe(false);
  });

  it('the Chair fights with their own abilities, and the save keeps everything', () => {
    const s = game(8);
    s.campaign.pendingChoice = 0;
    chooseEnding(s, 'spare');
    const b = startBattle(s, [{ id: 'salesman', level: 8 }]);
    autoplay(b, s);
    expect(b.outcome).not.toBeNull();
    s.gear.push(makeGear('chairBell', 'unique', 8, ['officious', 'chatty', 'pushy']));
    const back = deserialize(serialize(s));
    expect(back.companions[0].unique).toBe('committeeChair');
    expect(back.campaign.act).toBe(1);
    expect(maxStats(back.companions[0]).dignity).toBeGreaterThan(0);
  });

  it('old saves get an empty campaign and depot', () => {
    const s = game();
    const raw = JSON.parse(serialize(s));
    delete raw.campaign;
    delete raw.reserve;
    raw.version = 8;
    const back = deserialize(JSON.stringify(raw));
    expect(back.campaign.act).toBe(0);
    expect(back.reserve).toEqual([]);
  });

  it('balance: Act I boss and mini-boss are beatable but not free (bot, solo L5 / party L7)', () => {
    const run = (level: number, comps: number, specs: (s: GameState) => { id: string; level: number }[], n = 60) => {
      let wins = 0;
      for (let i = 0; i < n; i++) {
        const s = game(level);
        autoSpend(s.player);
        for (let c = 0; c < comps; c++) {
          const m = createCharacter('C', (['cleric', 'bard'] as const)[c], level);
          autoSpend(m);
          s.companions.push(m);
        }
        const b = startBattle(s, specs(s), { hostile: true });
        autoplay(b, s);
        if (b.outcome === 'win') wins++;
      }
      return wins / n;
    };
    const sign = run(5, 0, (s) => [{ id: 'signGuy', level: s.player.level }]);
    const chair = run(7, 2, (s) => [{ id: 'committeeChair', level: s.player.level }, { id: 'pigeon', level: 6 }, { id: 'pigeon', level: 6 }]);
    console.log(`Sign Guy solo L5 win ${(sign * 100).toFixed(0)}% · Chair + 2 escorts, party of 3 at L7, fresh: win ${(chair * 100).toFixed(0)}%`);
    expect(sign).toBeGreaterThan(0.3);
    expect(chair).toBeGreaterThan(0.3);
  });
});

describe('story day counter', () => {
  it('old saves (no count) mean one step done; reset clears it', () => {
    const s = newGame('T', 'barbarian');
    s.campaign.lastDoneDay = localDay(Date.now());
    delete s.campaign.doneToday;
    expect(stepsDoneToday(s)).toBe(1);
    resetStoryDay(s);
    expect(stepsDoneToday(s)).toBe(0);
  });

  it('every step but the last has its own reason to stop, shown only at the daily limit', () => {
    const pauses = ACTS[0].steps.slice(0, -1).map((st) => st.pause?.join(' '));
    expect(pauses.every(Boolean)).toBe(true);
    expect(new Set(pauses).size).toBe(pauses.length);
    const s = game();
    startStep(s, ctx, 0, DAY1);
    finishStep(s, DAY1);
    expect(s.campaign.unread!.lines.join(' ')).not.toContain(ACTS[0].steps[0].pause![0]);
    s.campaign.unread = null;
    expect(autoStartStory(s, ctx, DAY1)).toBe(true);
    finishStep(s, DAY1);
    expect(storyStatus(s, DAY1).kind).toBe('tomorrow');
    expect(pauseLines(s)).toEqual(ACTS[0].steps[1].pause);
  });

  it('steps after the first start by themselves, with the objective in a card', () => {
    const s = game();
    expect(autoStartStory(s, ctx, DAY1)).toBe(false); // the act's first step waits for its dialogue
    startStep(s, ctx, 0, DAY1);
    finishStep(s, DAY1);
    s.tracked = null;
    expect(autoStartStory(s, ctx, DAY1)).toBe(false); // waits until the outro card is closed
    s.campaign.unread = null;
    expect(autoStartStory(s, ctx, DAY1)).toBe(true);
    expect(s.campaign.started).toBe(true);
    expect(s.tracked).toBe('story');
    expect(s.campaign.unread!.lines.at(-1)).toContain('different kinds of places');
    finishStep(s, DAY1);
    s.campaign.unread = null;
    s.campaign.queue = [];
    expect(autoStartStory(s, ctx, DAY1 + 3600_000)).toBe(false); // daily limit
    expect(autoStartStory(s, ctx, DAY1 + DAY)).toBe(true); // next day
    expect(s.campaign.unread!.note).toBe(true);
    expect(currentStep(s)!.kind).toBe('walk');
  });

  it('asking around shows what each kind of place says', () => {
    const s = game();
    startStep(s, ctx, 0, DAY1);
    finishStep(s, DAY1);
    s.campaign.unread = null;
    autoStartStory(s, ctx, DAY1);
    s.campaign.unread = null;
    storyOnVisit(s, POIS[0], DAY1);
    expect(s.campaign.unread!.note).toBe(true);
    expect(s.campaign.unread!.lines).toContain(ACTS[0].steps[1].askLines!.guild);
    storyOnVisit(s, POIS[3], DAY1);
    // the second place's card waits behind the first: nothing is replaced
    expect(s.campaign.unread!.lines).toContain(ACTS[0].steps[1].askLines!.guild);
    expect(s.campaign.queue![0].lines).toContain(ACTS[0].steps[1].askLines!.tavern);
    storyOnVisit(s, POIS[4], DAY1);
    expect(s.campaign.step).toBe(2);
    expect(s.campaign.queue!.at(-1)!.lines[0]).toBe(ACTS[0].steps[1].askLines!.travel);
    expect(nextStoryCard(s)!.lines).toContain(ACTS[0].steps[1].askLines!.tavern);
    expect(autoStartStory(s, ctx, DAY1 + DAY)).toBe(false); // cards still to read
    nextStoryCard(s);
    nextStoryCard(s);
    expect(s.campaign.unread).toBeNull();
  });

  it('story places avoid spots away from streets, and can be reported once a day', () => {
    // one street running east-west 50 m north of home; everything south of it is a field
    const line = [offset(HOME, 50, -2000), offset(HOME, 50, 2000)].flatMap((p) => [p.lat, p.lon]);
    const idx = new RoadIndex(HOME, [line]);
    const roads = () => idx;
    for (let i = 0; i < 20; i++) {
      const spot = pickStoryPlace(HOME, [], 'guild', 'tavern', { roads });
      expect(Math.abs(distance(spot, offset(HOME, 50, 0)) - distance(spot, HOME))).toBeLessThan(400);
      expect(idx.nearest(spot)!.dist).toBeLessThan(1);
    }
    const onStreet = poi('onStreet', 'travel', 60, 300);
    const inField = poi('inField', 'travel', -400, 0);
    for (let i = 0; i < 10; i++) expect(pickStoryPlace(HOME, [onStreet, inField], 'travel', 'emporium', { roads }).poiId).toBe('onStreet');

    // a Sign Guy place picked without road data is checked later and moved onto the street
    const s = game();
    s.campaign.act = 0;
    s.campaign.step = 4; // The Sign Guy (fight)
    s.campaign.lastDoneDay = null;
    const pois = [poi('stopBack', 'travel', 80, 200)];
    startStep(s, { pos: HOME, pois }, undefined, DAY1);
    expect(s.campaign.place!.poiId).toBe('stopBack');
    expect(checkStoryPlace(s, HOME, pois, roads)).toBe(true);
    expect(idx.nearest(s.campaign.place!)!.dist).toBeLessThan(1);

    // "not reachable": somewhere else, once a day
    const more = [...pois, poi('shopX', 'emporium', 50, -300)];
    expect(canReportPlace(s, DAY1)).toBe(true);
    expect(reportPlaceUnreachable(s, { pos: HOME, pois: more }, DAY1, roads)).toBe(true);
    expect(s.campaign.place!.poiId).toBe('shopX');
    expect(canReportPlace(s, DAY1 + 3600_000)).toBe(false);
    expect(reportPlaceUnreachable(s, { pos: HOME, pois: more }, DAY1 + 3600_000, roads)).toBe(false);
    expect(canReportPlace(s, DAY1 + DAY)).toBe(true);
  });

  it('with the story place still unknown, active objective has neither ring nor arrow', () => {
    const s = game();
    s.tutorial.done = true;
    s.campaign.started = true;
    s.campaign.step = 0;
    s.campaign.place = null;
    s.tracked = 'story';
    expect(trackTarget(s, HOME, [])).toBeNull();
  });
});
