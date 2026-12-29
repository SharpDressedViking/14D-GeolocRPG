import { describe, expect, it } from 'vitest';
import { canReportGuide, GUIDE_STEPS, guideReportUnreachable, GUIDE, guideOnBaseSetUp, guideOnBattleWon, guideOnZoneCleared, guideStep, guideTavernExtras, guideTick, guideZoneWave, skipGuide } from '../../src/guide';
import { createCharacter } from '../../src/character';
import { placeBase } from '../../src/base';
import { storyStatus } from '../../src/campaign';
import { turnInQuests } from '../../src/quests';
import { updateSpawns } from '../../src/spawns';
import { roadsCovering, setRoads } from '../../src/roads';
import { exportText, readSave } from '../../src/saves';

function deserialize(text: string) {
  const res = readSave(text);
  if (res.outcome !== 'ok') throw new Error(`readSave failed: ${res.outcome}`);
  return res.state;
}
const serialize = (s: Parameters<typeof exportText>[0]) => exportText(s, null);
import { newGame } from '../../src/state';
import type { Poi } from '../../src/types';
import { distance, offset } from '../../src/util';
import { findZone } from '../../src/zones';
import type { GameState } from '../../src/types';
const unread = (s: GameState) => s.tutorial.unread;

const HOME = { lat: 45.4642, lon: 9.19 };
const none = new Set<string>();

describe('guided tutorial', () => {
  it('runs fight → tavern → recruit → quest → shop → zone, then opens Act I', () => {
    const s = newGame('T', 'bard');
    expect(guideStep(s)).toBe('fight');
    expect(storyStatus(s).kind).toBe('tutorial');
    // first enemy, ~60 m away, alone on the map
    expect(guideTick(s, HOME, [], none, true)).toBe(true);
    const sp = s.spawns.find((x) => x.tutorial)!;
    expect(Math.abs(distance(HOME, sp) - GUIDE.firstEnemyDist)).toBeLessThanOrEqual(10.5);
    expect(s.tutorial.unread).not.toBeNull();
    s.spawns.push({ id: 'other', ...offset(HOME, 30, 0), enemies: [{ id: 'pigeon', level: 1 }], expires: Date.now() + 60_000 });
    updateSpawns(s, HOME);
    expect(s.spawns.map((x) => x.id)).toEqual([sp.id]);
    guideOnBattleWon(s, sp.id);
    expect(guideStep(s)).toBe('tavern');

    // no real tavern near: a tutorial one appears 80-120 m away
    const far: Poi = { id: 'farBar', name: 'Far Bar', type: 'tavern', ...offset(HOME, 900, 0) };
    guideTick(s, HOME, [far], none, true);
    const tav = s.tutorial.places[0];
    expect(tav.type).toBe('tavern');
    expect(distance(HOME, tav)).toBeGreaterThanOrEqual(79);
    expect(distance(HOME, tav)).toBeLessThanOrEqual(121);
    guideTick(s, tav, [far], new Set([tav.id]), true);
    expect(guideStep(s)).toBe('recruit');
    expect(guideTavernExtras(s, tav.id).freeCompanion).toBe(true);
    expect(guideTavernExtras(s, 'farBar').freeCompanion).toBe(false);
    s.companions.push(createCharacter('Free', 'cleric', 1));
    guideTick(s, tav, [], new Set([tav.id]), true);
    expect(guideStep(s)).toBe('quest');

    const q = guideTavernExtras(s, tav.id).quest!;
    expect(q.tutorial).toBe(true);
    s.quests.push(q);
    s.tutorial.unread = null;
    guideTick(s, tav, [], none, true); // its enemy appears, with a card saying what to do
    expect(s.spawns.some((x) => x.tutorial)).toBe(true);
    expect(unread(s)?.title).toContain('Job accepted');
    s.tutorial.unread = null;
    q.done = true;
    guideTick(s, tav, [], none, true); // a card says to hand it in
    expect(unread(s)?.text).toContain('hand it in');
    turnInQuests(s, tav);
    guideTick(s, tav, [], none, true);
    expect(guideStep(s)).toBe('shop');
    expect(s.tutorial.places.some((p) => p.id === tav.id)).toBe(false); // tutorial tavern gone

    // a real shop close by is used
    const shop: Poi = { id: 'shop', name: 'Real Shop', type: 'alchemist', ...offset(HOME, 120, 40) };
    guideTick(s, HOME, [shop], none, true);
    expect(s.tutorial.shopId).toBe('shop');
    guideTick(s, shop, [shop], new Set(['shop']), true);
    expect(s.tutorial.shopVisited).toBe(true);
    guideTick(s, HOME, [shop], none, true);
    expect(guideStep(s)).toBe('zone');
    const z = s.tutorial.zone!;
    expect(findZone(s, z.id)).toBe(z);
    expect(Math.abs(distance(HOME, z) - GUIDE.zoneDist)).toBeLessThanOrEqual(25.5);
    expect(guideZoneWave(s, 1)).toEqual([{ id: 'pigeonDon', level: 1 }]);
    guideOnZoneCleared(s);
    expect(guideStep(s)).toBe('base'); // last step: set up the Base
    expect(s.tutorial.done).toBe(false);
    expect(storyStatus(s).kind).toBe('tutorial');
    placeBase(s, HOME);
    guideOnBaseSetUp(s);
    expect(s.tutorial.done).toBe(true);
    expect(storyStatus(s).kind).toBe('ready');
  });

  it('waits for places before choosing; old saves and skipping go straight to the story', () => {
    const s = newGame('T', 'rogue');
    guideTick(s, HOME, [], none, true);
    guideOnBattleWon(s, s.tutorial.spawnId!);
    expect(guideTick(s, HOME, [], none, false)).toBe(false);
    expect(s.tutorial.tavernId).toBeNull();
    const raw = JSON.parse(serialize(s));
    delete raw.tutorial;
    expect(deserialize(JSON.stringify(raw)).tutorial.done).toBe(true);
    skipGuide(s);
    expect(s.tutorial.done).toBe(true);
    expect(s.spawns.some((x) => x.tutorial)).toBe(false);
    expect(storyStatus(s).kind).toBe('ready');
  });
});

describe('tutorial companion', () => {
  it('is of the class across the hexagon', async () => {
    const { oppositeClass } = await import('../../src/data/talents');
    const { randomCompanion } = await import('../../src/build');
    expect(oppositeClass('barbarian')).toBe('bard');
    expect(oppositeClass('rogue')).toBe('wizard');
    expect(oppositeClass('cleric')).toBe('warrior');
    expect(oppositeClass('bard')).toBe('barbarian');
    expect(randomCompanion(3, oppositeClass('wizard')).classId).toBe('rogue');
  });

  it('queues cards instead of dropping one that was not read yet', async () => {
    const { guideCardRead } = await import('../../src/guide');
    const s = newGame('T', 'bard');
    guideTick(s, HOME, [], none, true); // welcome card
    const sp = s.spawns.find((x) => x.tutorial)!;
    guideOnBattleWon(s, sp.id); // first win, while the welcome card is still unread
    expect(s.tutorial.unread?.title).toContain('Welcome');
    guideCardRead(s);
    expect(s.tutorial.unread?.title).toContain('First win');
    guideCardRead(s);
    expect(s.tutorial.unread).toBeNull();
    expect(s.tutorial.last?.title).toContain('First win');
  });

  it('tutorial places sit on streets, and can be reported once a day', () => {
    // one street 50 m north of home, running east-west
    const line = [offset(HOME, 50, -2000), offset(HOME, 50, 2000)].flatMap((p) => [p.lat, p.lon]);
    const s = newGame('T', 'bard');
    s.tutorial.step = GUIDE_STEPS.indexOf('tavern');
    // placed before the ways were known: somewhere in a field
    setRoads(null);
    guideTick(s, HOME, [], new Set(), true);
    const pub = s.tutorial.places.find((p) => p.id === s.tutorial.tavernId)!;
    expect(pub.name).toBe('The Practice Pub');
    Object.assign(pub, offset(HOME, -110, 0));
    // the ways load: the pub moves onto a street
    setRoads(HOME, [line]);
    guideTick(s, HOME, [], new Set(), true);
    expect(Math.abs(distance(pub, offset(HOME, 50, 0)) - distance(pub, HOME))).toBeLessThan(200);
    const idx = roadsCovering(pub)!;
    expect(idx.nearest(pub)!.dist).toBeLessThan(1);
    // "not reachable": moved, once a day
    const before = { lat: pub.lat, lon: pub.lon };
    const day = new Date(2026, 11, 22, 10).getTime();
    expect(canReportGuide(s, day)).toBe(true);
    expect(guideReportUnreachable(s, HOME, [], day)).toBe('The Practice Pub');
    expect(distance(before, pub)).toBeGreaterThan(30);
    expect(idx.nearest(pub)!.dist).toBeLessThan(1);
    expect(canReportGuide(s, day + 3600_000)).toBe(false);
    expect(guideReportUnreachable(s, HOME, [], day + 3600_000)).toBeNull();
    expect(canReportGuide(s, day + 86_400_000)).toBe(true);
    // a real pub reported unreachable is swapped for a tutorial one, and never picked again
    const s2 = newGame('T', 'bard');
    s2.tutorial.step = GUIDE_STEPS.indexOf('tavern');
    const real = { id: 'realPub', name: 'Bar Sport', type: 'tavern' as const, ...offset(HOME, 52, 40) };
    guideTick(s2, HOME, [real], new Set(), true);
    expect(s2.tutorial.tavernId).toBe('realPub');
    expect(guideReportUnreachable(s2, HOME, [real], day)).toBe('The Practice Pub');
    expect(s2.tutorial.tavernId).not.toBe('realPub');
    setRoads(null);
  });
});
