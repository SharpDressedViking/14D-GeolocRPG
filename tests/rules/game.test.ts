import { describe, expect, it, beforeEach } from 'vitest';
import { cost } from '../../src/data/economy';
import { act, alive, rollEncounter, startBattle, stepAuto, walkAway, type Battle } from '../../src/combat';
import { canDrinkTapWater, rest, restTiers } from '../../src/rest';
import { createCharacter, gainXp, maxStats, unlockedAbilities } from '../helpers';
import { autoplay as bot } from '../bot';
import { CLASS_IDS } from '../../src/data/classes';
import { deserialize, serialize } from '../../src/saves';
import { newGame, tick, applyDefeat, isHumiliated } from '../../src/state';
import { processPosition } from '../../src/walk';
import { roadsNear, setRoads } from '../../src/roads';
import { removeSpawn, respawnAll, SPAWN, updateSpawns, wanderSpawns } from '../../src/spawns';
import { abandonZone, updateZones, zoneWave } from '../../src/zones';
import { ZONE_RULES } from '../../src/data/zones';
import { distance } from '../../src/util';
import { offset, setRng } from '../../src/util';
import { generateQuestOffers, onBattleWon, onVisit, questKindOrder, turnInQuests } from '../../src/quests';
import { shopStock } from '../../src/data/items';
import { fakePois, parseOverpass } from '../../src/pois';
import { REST_PROFILES, restProfile } from '../../src/data/places';
import type { GameState } from '../../src/types';

// deterministic PRNG
function mulberry(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

beforeEach(() => setRng(mulberry(42)));

const HOME = { lat: 45.4642, lon: 9.19 };

describe('walking', () => {
  it('ignores bad accuracy, noise and vehicles; counts walking', () => {
    const s = newGame('T', 'bard');
    const t0 = 1_000_000;
    processPosition(s, { ...HOME, accuracy: 10, time: t0 }, true);
    const bad = processPosition(s, { ...offset(HOME, 30, 0), accuracy: 80, time: t0 + 20000 }, true);
    expect(bad.reason).toBe('accuracy');
    // A poor fix still moves the player (no sticking to an old position) but counts nothing.
    expect(bad.accepted).toBe(true);
    expect(bad.counted).toBe(0);
    expect(s.lastPos!.lat).toBeCloseTo(offset(HOME, 30, 0).lat, 6);
    processPosition(s, { ...HOME, accuracy: 10, time: t0 + 1000 }, true); // fresh segment
    expect(processPosition(s, { ...offset(HOME, 2, 0), accuracy: 10, time: t0 + 20000 }, true).reason).toBe('noise');
    const walk = processPosition(s, { ...offset(HOME, 20, 0), accuracy: 10, time: t0 + 20000 }, true);
    expect(walk.counted).toBeGreaterThan(19);
    // 500 m in 20 s = 90 km/h
    const car = processPosition(s, { ...offset(HOME, 520, 0), accuracy: 10, time: t0 + 40000 }, true);
    expect(car.reason).toBe('speed');
    expect(s.walk.total).toBeLessThan(25);
  });

  it('a long pause between fixes (background, car ride) never counts', () => {
    const s = newGame('T', 'bard');
    const t0 = 1_000_000;
    processPosition(s, { ...HOME, accuracy: 10, time: t0 }, true);
    // 2 km in 10 minutes = 12 km/h, under the speed filter, but after a gap in fixes
    const back = processPosition(s, { ...offset(HOME, 2000, 0), accuracy: 10, time: t0 + 600_000 }, true);
    expect(back.reason).toBe('gap');
    expect(back.counted).toBe(0);
    expect(s.walk.total).toBe(0);
    expect(s.walk.today).toBe(0);
    // walking from there on counts again
    const walk = processPosition(s, { ...offset(HOME, 2020, 0), accuracy: 10, time: t0 + 615_000 }, true);
    expect(walk.counted).toBeGreaterThan(19);
  });

  it('teleport moves without counting distance', () => {
    const s = newGame('T', 'bard');
    processPosition(s, { ...HOME, accuracy: 5, time: 0, simulated: true }, true);
    processPosition(s, { ...offset(HOME, 900, 0), accuracy: 5, time: 1, simulated: true, teleport: true }, true);
    expect(s.walk.total).toBe(0);
  });

  it('walking gives about one find per km and never starts fights', () => {
    const s = newGame('T', 'bard');
    let pos = HOME;
    let t = 0;
    let finds = 0;
    processPosition(s, { ...pos, accuracy: 5, time: t }, true);
    for (let i = 0; i < 4000; i++) {
      pos = offset(pos, 10, 0);
      t += 7200; // 5 km/h
      const r = processPosition(s, { ...pos, accuracy: 5, time: t }, true);
      expect('encounter' in r).toBe(false);
      if (r.find) finds++;
    }
    const perKm = finds / (s.walk.total / 1000);
    expect(perKm).toBeGreaterThan(0.5);
    expect(perKm).toBeLessThan(1.6);
  });
});

function autoplay(b: Battle, s: GameState, useAbilities: boolean): void {
  bot(b, s, useAbilities);
  expect(b.phase).toBe('over');
}

describe('combat', () => {
  it('a level-1 hero of each class usually wins a normal encounter', () => {
    const rates: number[] = [];
    for (const cls of CLASS_IDS) {
      let wins = 0;
      let lostPct = 0;
      const N = 300;
      for (let i = 0; i < N; i++) {
        const s = newGame('T', cls);
        const b = startBattle(s, rollEncounter(s));
        autoplay(b, s, true);
        if (b.outcome === 'win') wins++;
        lostPct += 1 - s.player.cur.dignity / maxStats(s.player).dignity;
      }
      const rate = wins / N;
      // eslint-disable-next-line no-console
      console.log(`${cls}: win ${(rate * 100).toFixed(0)}%, avg Dignity lost ${((lostPct / N) * 100).toFixed(0)}%`);
      rates.push(rate);
    }
    for (const r of rates) expect(r).toBeGreaterThan(0.85);
  });

  it('defeat costs 10% coins, humiliates for 15 minutes, then back at 10% Dignity', () => {
    const s = newGame('T', 'wizard');
    s.coins = 100;
    const now = 1_000_000;
    applyDefeat(s, now);
    expect(s.coins).toBe(90);
    expect(isHumiliated(s, now + 14 * 60000)).toBe(true);
    tick(s, now + 16 * 60000);
    expect(isHumiliated(s, now + 16 * 60000)).toBe(false);
    expect(s.player.cur.dignity).toBeGreaterThanOrEqual(Math.round(maxStats(s.player).dignity * 0.1));
  });

  it('the fight goes on while a companion stands; defeat only on a full wipe', () => {
    const s = newGame('T', 'bard');
    s.companions.push(createCharacter('Ugo', 'barbarian'));
    const b = startBattle(s, [{ id: 'pigeon', level: 1 }]);
    s.player.cur.dignity = 0;
    let g = 0;
    while (b.phase !== 'over' && g++ < 300) {
      if (b.phase === 'auto') { stepAuto(b, s); continue; }
      act(b, s, { type: 'attack', target: b.enemies.find(alive)!.key });
    }
    if (b.outcome === 'win') {
      expect(s.player.cur.dignity).toBe(1); // back up after the win
      expect(s.humiliatedUntil).toBeNull();
    } else {
      expect(b.outcome).toBe('lose');
      expect(b.party.every((c) => !alive(c))).toBe(true);
    }
  });

  it('walking away flees with no rewards', () => {
    const s = newGame('T', 'bard');
    const b = startBattle(s, [{ id: 'pigeon', level: 1 }], { zone: { id: 'z', wave: 0, waves: 3 } });
    const coins = s.coins;
    walkAway(b);
    expect(b.outcome).toBe('fled');
    expect(b.walkedAway).toBe(true);
    expect(b.rewards).toBeUndefined();
    expect(s.coins).toBe(coins);
  });

  it('tavern rest: tiers cost more and restore more, end humiliation; tap water only when broke', () => {
    const s = newGame('T', 'bard');
    s.player.level = 2;
    const m = maxStats(s.player);
    applyDefeat(s, Date.now());
    s.coins = 100;
    expect(canDrinkTapWater(s, 'Pub')).toBe(false);
    expect(rest(s, 'Pub', 'mid')).toBe(true);
    expect(s.coins).toBe(100 - cost(24));
    expect(s.humiliatedUntil).toBeNull();
    expect(s.player.cur.dignity).toBeGreaterThan(0);
    for (const kind of ['Café', 'Bar', 'Pub', 'Restaurant', 'Ice cream', undefined]) {
      const tiers = restTiers(kind);
      expect(tiers.map((t) => t.id)).toEqual(['quick', 'mid', 'full']);
      expect(tiers.map((t) => t.costPerLevel)).toEqual([...tiers.map((t) => t.costPerLevel)].sort((a, b) => a - b));
      for (const t of tiers) for (const v of Object.values(t.restore)) expect(v).toBeGreaterThan(0);
    }
    s.coins = 3;
    expect(rest(s, 'Pub', 'full')).toBe(false);
    expect(canDrinkTapWater(s, 'Pub')).toBe(true);
    s.player.cur.dignity = 0;
    expect(rest(s, 'Pub', 'water')).toBe(true);
    expect(s.player.cur.dignity).toBe(Math.round(m.dignity * 0.1));
    s.coins = 1000;
    rest(s, 'Pub', 'full');
    expect(s.player.cur).toEqual(m);
  });

  it('companions fight and get back up after a win', () => {
    const s = newGame('T', 'barbarian');
    s.companions.push(createCharacter('Ugo', 'cleric'));
    const b = startBattle(s, [{ id: 'pigeon', level: 1 }]);
    b.party[1].char!.cur.dignity = 0; // KO before the fight
    autoplay(b, s, false);
    expect(b.outcome).toBe('win');
    expect(s.companions[0].cur.dignity).toBe(1);
  });

  it('the boss cannot be fled', () => {
    const s = newGame('T', 'bard');
    const b = startBattle(s, [{ id: 'attendant', level: 1 }]);
    while (b.phase === 'auto') stepAuto(b, s);
    if (b.phase === 'input') expect(() => act(b, s, { type: 'flee' })).toThrow();
  });
});

describe('progression', () => {
  it('levels up: +2 stat points each level, +1 talent point every 3 levels', () => {
    const c = createCharacter('T', 'wizard');
    expect(unlockedAbilities(c)).toEqual(['vlookup']);
    const msgs = gainXp(c, 2000);
    expect(c.level).toBeGreaterThanOrEqual(5);
    expect(c.statPoints).toBe(2 * (c.level - 1));
    expect(c.talentPoints).toBe(Math.floor(c.level / 3));
    expect(msgs.some((m) => m.includes('talent point'))).toBe(true);
  });
});

describe('quests', () => {
  it('delivery is picked up and delivered on visit; pest control counts kills', () => {
    const s = newGame('T', 'bard');
    const pois = fakePois(HOME);
    const tavern = pois.find((p) => p.type === 'tavern')!;
    const offers = generateQuestOffers(tavern, pois, 1, 4);
    expect(offers.length).toBeGreaterThan(0);
    const delivery = offers.find((q) => q.kind === 'delivery');
    if (delivery) {
      s.quests.push(delivery);
      onVisit(s, delivery.pickupPoi!);
      expect(delivery.pickedUp).toBe(true);
      const coins = s.coins;
      onVisit(s, delivery.dropPoi!);
      expect(s.coins).toBe(coins + delivery.rewardCoins);
      expect(s.quests).not.toContain(delivery);
    }
    s.quests.push({ id: 'x', kind: 'pestControl', title: 'P', text: '', rewardCoins: 50, rewardXp: 10, enemyId: 'pigeon', count: 2, progress: 0, done: false });
    onBattleWon(s, ['pigeon', 'pigeon', 'salesman']);
    expect(s.quests[0].done).toBe(true);
    turnInQuests(s);
    expect(s.quests).toHaveLength(0);
  });
});

describe('persistence and data', () => {
  it('round-trips a save', () => {
    const s = newGame('Ulfr', 'cleric');
    s.coins = 123;
    const back = deserialize(serialize(s));
    expect(back.coins).toBe(123);
    expect(back.player.name).toBe('Ulfr');
    expect(() => deserialize('{"nope":1}')).toThrow();
  });

  it('parses Overpass results into places', () => {
    const json = {
      elements: [
        { type: 'node', id: 1, lat: 45.4643, lon: 9.1901, tags: { amenity: 'cafe', name: 'Bar Roma' } },
        { type: 'way', id: 2, center: { lat: 45.465, lon: 9.191 }, tags: { amenity: 'parking' } },
        { type: 'node', id: 3, lat: 45.4644, lon: 9.1902, tags: { amenity: 'bench' } },
      ],
    };
    const pois = parseOverpass(json, HOME);
    expect(pois.map((p) => p.type)).toEqual(['tavern', 'hostile']);
    expect(pois[1].name).toBe('Parking Lot');
  });

  it('keeps specific amenities over transport tags and marks landmark-named stops', () => {
    const near = (id: number, tags: Record<string, string>) => ({ type: 'node', id, lat: 45.4643 + id * 1e-5, lon: 9.1901, tags });
    const json = {
      elements: [
        near(1, { amenity: 'post_office', name: 'Poste Italiane', public_transport: 'station' }),
        near(2, { amenity: 'pharmacy', name: 'Farmacia Centrale', highway: 'bus_stop' }),
        near(3, { highway: 'bus_stop', public_transport: 'platform', name: 'Poste' }),
        { type: 'node', id: 4, lat: 45.4653, lon: 9.1901, tags: { highway: 'bus_stop', name: 'Farmacia Comunale' } },
        near(5, { amenity: 'restaurant', name: 'Trattoria' }),
        { type: 'node', id: 6, lat: 45.4663, lon: 9.1901, tags: { shop: 'ice_cream', name: 'Gelateria' } },
      ],
    };
    const pois = parseOverpass(json, HOME);
    const byId = Object.fromEntries(pois.map((p) => [p.id, p]));
    expect(byId['node/1']).toMatchObject({ type: 'guild', kind: 'Post office', name: 'Poste Italiane' });
    expect(byId['node/2']).toMatchObject({ type: 'alchemist', kind: 'Pharmacy', name: 'Farmacia Centrale' });
    expect(byId['node/3']).toMatchObject({ type: 'travel', kind: 'Bus stop', name: 'Stop: Poste' });
    expect(restProfile(byId['node/5'].kind).label).toBe('Restaurant');
    expect(byId['node/5']).toMatchObject({ type: 'tavern', kind: 'Restaurant' });
    expect(byId['node/6']).toMatchObject({ type: 'tavern', kind: 'Ice cream' });
    expect(byId['node/4']).toMatchObject({ type: 'travel', kind: 'Bus stop', name: 'Stop: Farmacia Comunale' });
  });
});

describe('tavern rest profiles', () => {
  it('each kind has its own menu, leans on a signature resource, restores everything a bit', () => {
    const sig = (kind: string, tier: number) => restProfile(kind).tiers[tier].restore;
    expect(sig('Café', 1).caffeine).toBeGreaterThan(sig('Café', 1).patience);
    expect(sig('Pub', 1).patience).toBeGreaterThan(sig('Pub', 1).caffeine);
    expect(sig('Restaurant', 1).dignity).toBeGreaterThan(sig('Restaurant', 1).caffeine);
    expect(restProfile('Bar').tiers.map((t) => t.name)).not.toContain('Proper Meal');
    for (const p of [...Object.values(REST_PROFILES), restProfile(undefined)]) {
      const full = p.tiers[2].restore;
      expect(Math.min(...Object.values(full))).toBeGreaterThanOrEqual(0.6);
    }
  });
});

describe('place subtypes', () => {
  it('shops differ by kind but default to category stock', () => {
    const price = (type: any, kind: string | undefined, id: string) => shopStock(type, kind).find((x) => x.item.id === id)?.price;
    expect(shopStock('emporium', undefined).map((x) => x.item.id).sort()).toEqual(['chamomile', 'croissant', 'espresso']);
    expect(price('emporium', 'Bakery', 'croissant')).toBeLessThan(price('emporium', undefined, 'croissant')!);
    expect(price('emporium', 'Convenience store', 'espresso')).toBeGreaterThan(price('emporium', 'Supermarket', 'espresso')!);
    expect(price('armorer', 'Stationery', 'keyring')).toBeUndefined();
  });

  it('quest givers bias quest kinds; post office only gives deliveries', () => {
    expect(questKindOrder('Post office')).toEqual(['delivery']);
    expect(questKindOrder(undefined).sort()).toEqual(['bounty', 'delivery', 'errands', 'patrol', 'pestControl', 'zoneClearing']);
    let pubFights = 0;
    for (let i = 0; i < 400; i++) if (['pestControl', 'zoneClearing', 'bounty'].includes(questKindOrder('Pub')[0])) pubFights++;
    expect(pubFights).toBeGreaterThan(240); // expected 75%
  });

  it('bank hand-in pays 10% more coins; delivery text depends on destination', () => {
    const s = newGame('T', 'bard');
    s.quests.push({ id: 'x', kind: 'pestControl', title: 'P', text: '', rewardCoins: 100, rewardXp: 10, enemyId: 'pigeon', count: 1, progress: 1, done: true });
    const coins = s.coins;
    turnInQuests(s, { id: 'b', name: 'Bank', type: 'guild', kind: 'Bank', lat: 0, lon: 0 });
    expect(s.coins).toBe(coins + 110);
    const pois = fakePois(HOME).filter((p) => p.type === 'guild' || p.type === 'tavern');
    const from = { ...pois[0], kind: 'Post office' };
    const [q] = generateQuestOffers(from, pois, 1, 1);
    expect(q.kind).toBe('delivery');
    expect(q.text).toContain(q.dropPoi!.name);
  });
});

describe('walking rewards', () => {
  it('finds are rare (~1 per km) and daily goals pay once per day', () => {
    const s = newGame('T', 'bard');
    let pos = HOME;
    let t = new Date(2026, 11, 13, 9, 0).getTime();
    let finds = 0;
    const daily: string[] = [];
    processPosition(s, { ...pos, accuracy: 5, time: t }, true);
    for (let i = 0; i < 4000; i++) {
      pos = offset(pos, 10, 0);
      t += 7200;
      const r = processPosition(s, { ...pos, accuracy: 5, time: t }, true);
      if (r.find) finds++;
      if (r.daily) daily.push(...r.daily.filter((m) => m.startsWith('🚶')));
    }
    const perKm = finds / (s.walk.total / 1000);
    expect(perKm).toBeGreaterThan(0.4);
    expect(perKm).toBeLessThan(1.8);
    // 40 km over ~8 hours, same day: both goals, once each
    expect(daily.length).toBe(2);
    // next day resets
    const r = processPosition(s, { ...offset(pos, 10, 0), accuracy: 5, time: t + 24 * 3600 * 1000, simulated: true }, true);
    expect(s.walk.today).toBeLessThan(20);
    expect(r.daily).toBeUndefined();
  });
});

describe('map spawns', () => {
  it('keeps about 3 groups on a phone screen (~145 x 290 m) on average', () => {
    let inView = 0;
    const N = 200;
    for (let k = 0; k < N; k++) {
      const s = newGame('T', 'bard');
      respawnAll(s, HOME, 1_000_000);
      inView += s.spawns.filter((sp) => {
        const east = distance(HOME, { lat: HOME.lat, lon: sp.lon });
        const north = distance(HOME, { lat: sp.lat, lon: HOME.lon });
        return east <= 72 && north <= 145;
      }).length;
    }
    expect(inView / N).toBeGreaterThan(2.5);
    expect(inView / N).toBeLessThan(4);
  });

  it('with road data, spawns on ways and wanders without leaving them', () => {
    // a grid of streets every 100 m around HOME (lines as flat lat,lon pairs)
    const lines: number[][] = [];
    for (let k = -4; k <= 4; k++) {
      const a = offset(HOME, k * 100, -500), b = offset(HOME, k * 100, 500);
      const c = offset(HOME, -500, k * 100), d = offset(HOME, 500, k * 100);
      lines.push([a.lat, a.lon, b.lat, b.lon], [c.lat, c.lon, d.lat, d.lon]);
    }
    setRoads(HOME, lines);
    const idx = roadsNear(HOME)!;
    const s = newGame('T', 'bard');
    const t0 = 3_000_000;
    respawnAll(s, HOME, t0);
    for (const sp of s.spawns) expect(idx.walkable(sp)).toBe(true);
    wanderSpawns(s, HOME, t0);
    let t = t0;
    const start = s.spawns.map((sp) => ({ lat: sp.lat, lon: sp.lon }));
    for (let i = 0; i < 300; i++) {
      wanderSpawns(s, HOME, (t += SPAWN.wanderStepMs));
      for (const sp of s.spawns) expect(idx.walkable(sp)).toBe(true);
    }
    expect(s.spawns.some((sp, i) => distance(start[i], sp) > 20)).toBe(true);
    // a group stranded in a block walks back to the street
    const stranded = s.spawns[0];
    Object.assign(stranded, offset(HOME, 125, 125)); // 25 m from the streets
    for (let i = 0; i < 30; i++) wanderSpawns(s, offset(HOME, -200, -200), (t += SPAWN.wanderStepMs));
    expect(idx.walkable(stranded)).toBe(true);
    setRoads(null);
  });

  it('wanders slowly, never into tap range', () => {
    const s = newGame('T', 'bard');
    const t0 = 2_000_000;
    respawnAll(s, HOME, t0);
    const start = s.spawns.map((sp) => ({ lat: sp.lat, lon: sp.lon }));
    wanderSpawns(s, HOME, t0); // first call only starts the clock
    let t = t0;
    for (let i = 0; i < 20; i++) wanderSpawns(s, HOME, (t += SPAWN.wanderStepMs));
    s.spawns.forEach((sp, i) => {
      const d = distance(start[i], sp);
      expect(d).toBeLessThanOrEqual(SPAWN.wanderSpeed * 60 + 1);
      expect(distance(HOME, sp)).toBeGreaterThanOrEqual(SPAWN.tapRange - 0.01);
    });
    expect(s.spawns.some((sp, i) => distance(start[i], sp) > 1)).toBe(true);
  });

  it('fills an empty area, trickles in up to the target, expires and drops far groups', () => {
    const s = newGame('T', 'bard');
    s.tutorial.done = true; // tutorial step 1 shows only its own enemy
    const t0 = 1_000_000;
    expect(updateSpawns(s, HOME, t0)).toBe(true);
    expect(s.spawns.length).toBe(Math.ceil(SPAWN.target / 2));
    for (const sp of s.spawns) {
      const d = distance(HOME, sp);
      expect(d).toBeGreaterThanOrEqual(SPAWN.minDist - 1);
      expect(d).toBeLessThanOrEqual(SPAWN.radius + 1);
    }
    expect(updateSpawns(s, HOME, t0 + 1000)).toBe(false); // throttled
    for (let i = 1; i <= 10; i++) updateSpawns(s, HOME, t0 + i * SPAWN.refillMs);
    expect(s.spawns.length).toBe(SPAWN.target);
    removeSpawn(s, s.spawns[0].id);
    expect(s.spawns.length).toBe(SPAWN.target - 1);
    // walk 2 km away: old groups vanish, a new batch appears
    const far = offset(HOME, 2000, 0);
    updateSpawns(s, far, t0 + 300_000);
    expect(s.spawns.every((sp) => distance(far, sp) <= SPAWN.radius + 1)).toBe(true);
    // everything expires eventually
    updateSpawns(s, far, t0 + 300_000 + SPAWN.lifetimeMax + 1);
    expect(s.spawns.every((sp) => sp.expires > t0 + 300_000 + SPAWN.lifetimeMax)).toBe(true);
  });
});

describe('daily hostile zones', () => {
  it('generates once per day around the player, prefers real anchors, reveals by walking', () => {
    const s = newGame('T', 'bard');
    const day1 = new Date(2026, 11, 14, 10).getTime();
    const pois = fakePois(HOME);
    expect(updateZones(s, HOME, pois, false, day1).revealed).toEqual([]);
    expect(s.zones.list.length).toBe(0); // waits for places
    updateZones(s, HOME, pois, true, day1);
    expect(s.zones.cells.length).toBe(9);
    const n = s.zones.list.length;
    updateZones(s, HOME, pois, true, day1 + 1000);
    expect(s.zones.list.length).toBe(n); // stable during the day
    for (const z of s.zones.list) {
      if (z.place) expect(pois.some((p) => p.type === 'hostile' && p.name === z.place)).toBe(true);
    }
    // walking onto each zone reveals it
    for (const z of s.zones.list.slice(0, n)) updateZones(s, z, pois, true, day1 + 2000);
    expect(s.zones.list.slice(0, n).every((z) => z.found)).toBe(true);
    // next day: fresh set
    updateZones(s, HOME, pois, true, new Date(2026, 11, 15, 10).getTime());
    expect(s.zones.list.every((z) => !z.found && z.wave === 0)).toBe(true);
  });

  it('roughly matches the configured density', () => {
    const s = newGame('T', 'bard');
    const day = new Date(2026, 11, 14, 10).getTime();
    for (let i = 0; i < 20; i++) for (let j = 0; j < 20; j++) updateZones(s, offset(HOME, i * 1500, j * 1500), [], true, day);
    const perCell = s.zones.list.length / s.zones.cells.length;
    expect(perCell).toBeGreaterThan(ZONE_RULES.chancePerCell - 0.1);
    expect(perCell).toBeLessThan(ZONE_RULES.chancePerCell + 0.1);
  });

  it('waves end with a boss you cannot flee from; abandoning resets with a cooldown', () => {
    const s = newGame('T', 'barbarian');
    updateZones(s, HOME, [], true, Date.now());
    const z = s.zones.list[0] ?? { id: 'z', name: 'Z', theme: 'park', lat: 0, lon: 0, found: true, wave: 0, cleared: false };
    const w1 = zoneWave(s, z, 0);
    expect(w1.length).toBeGreaterThan(0);
    const boss = startBattle(s, zoneWave(s, z, ZONE_RULES.waves - 1), { hostile: true, zone: { id: z.id, wave: 2, waves: 3 } });
    expect(boss.boss).toBe(true);
    z.wave = 2;
    abandonZone(s, z);
    expect(z.wave).toBe(0);
    expect(s.cooldowns[`zone:${z.id}`]).toBeGreaterThan(Date.now());
  });

  it('clearing a zone completes any Zone Clearing quest', () => {
    const s = newGame('T', 'bard');
    s.quests.push({ id: 'q', kind: 'zoneClearing', title: 'Z', text: '', rewardCoins: 1, rewardXp: 1, done: false });
    onBattleWon(s, ['pigeon']);
    expect(s.quests[0].done).toBe(false);
    onBattleWon(s, [], true);
    expect(s.quests[0].done).toBe(true);
  });
});

describe('save reset', () => {
  it('rejects saves from before the progress reset', () => {
    const s = newGame('T', 'bard');
    expect(deserialize(serialize(s)).player.name).toBe('T');
    expect(() => deserialize(JSON.stringify({ ...s, version: 1 }))).toThrow(/progress reset/);
  });
});

describe('zone bosses', () => {
  it('every theme has a unique boss in every level band', async () => {
    const { ZONE_THEMES } = await import('../../src/data/zones');
    const { ENEMIES, ENEMY_TIERS, ZONE_BOSS_IDS } = await import('../../src/data/enemies');
    for (const t of ZONE_THEMES) {
      for (const tier of ENEMY_TIERS) {
        const fit = ZONE_BOSS_IDS.filter((id) => ENEMIES[id].tier === tier.tier && ENEMIES[id].themes?.includes(t.key));
        expect(fit.length, `${t.key} tier ${tier.tier}`).toBe(1);
      }
    }
    for (const id of ZONE_BOSS_IDS) expect(ENEMIES[id].moves?.length, id).toBeGreaterThanOrEqual(2);
  });

  it('only show up in the last wave, never on the map', async () => {
    const { ZONE_BOSS_IDS, ENEMIES } = await import('../../src/data/enemies');
    const s = newGame('T', 'barbarian');
    s.companions.push(createCharacter('C', 'cleric', 1));
    const z = { id: 'z', name: 'Z', theme: 'park', lat: 0, lon: 0, found: true, wave: 0, cleared: false };
    for (let lvl = 1; lvl <= 33; lvl += 4) {
      s.player.level = lvl;
      for (let i = 0; i < 30; i++) {
        for (const e of rollEncounter(s)) expect(ZONE_BOSS_IDS).not.toContain(e.id);
        for (const e of zoneWave(s, z, 0)) expect(ZONE_BOSS_IDS).not.toContain(e.id);
        const last = zoneWave(s, z, ZONE_RULES.waves - 1);
        expect(ZONE_BOSS_IDS).toContain(last[0].id);
        expect(ENEMIES[last[0].id].themes).toContain('park');
        expect(last.slice(1).every((e) => !ZONE_BOSS_IDS.includes(e.id))).toBe(true);
      }
    }
  });

  it('use their moves and get angry at half Dignity', () => {
    setRng(() => 0.1); // always a move
    const s = newGame('T', 'warrior');
    const b = startBattle(s, [{ id: 'pigeonDon', level: 1 }], { hostile: true });
    const boss = b.enemies[0];
    boss.hp = Math.floor(boss.maxHp / 2);
    bot(b, s);
    setRng(Math.random);
    expect(b.log.some((l) => l.includes('Pigeon Godfather uses'))).toBe(true);
    expect(b.log.some((l) => l.includes('Family Business'))).toBe(true);
  });
});
