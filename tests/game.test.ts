import { describe, expect, it, beforeEach } from 'vitest';
import { act, alive, current, rollEncounter, startBattle, stepAuto, type Battle } from '../src/combat';
import { createCharacter, gainXp, maxStats, unlockedAbilities, canAffordProxy } from './helpers';
import { CLASS_IDS } from '../src/data/classes';
import { deserialize, newGame, serialize, tick, applyDefeat, isHumiliated } from '../src/state';
import { processPosition } from '../src/walk';
import { offset, setRng } from '../src/util';
import { generateQuestOffers, onBattleWon, onVisit, questKindOrder, turnInQuests } from '../src/quests';
import { shopStock } from '../src/data/items';
import { fakePois, parseOverpass } from '../src/pois';
import { REST_PROFILES, restProfile } from '../src/data/places';
import type { GameState } from '../src/types';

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
    expect(processPosition(s, { ...offset(HOME, 30, 0), accuracy: 80, time: t0 + 20000 }, true).reason).toBe('accuracy');
    expect(processPosition(s, { ...offset(HOME, 2, 0), accuracy: 10, time: t0 + 20000 }, true).reason).toBe('noise');
    const walk = processPosition(s, { ...offset(HOME, 20, 0), accuracy: 10, time: t0 + 20000 }, true);
    expect(walk.counted).toBeGreaterThan(19);
    // 500 m in 20 s = 90 km/h
    const car = processPosition(s, { ...offset(HOME, 520, 0), accuracy: 10, time: t0 + 40000 }, true);
    expect(car.reason).toBe('speed');
    expect(s.walk.total).toBeLessThan(25);
  });

  it('teleport moves without counting distance', () => {
    const s = newGame('T', 'bard');
    processPosition(s, { ...HOME, accuracy: 5, time: 0, simulated: true }, true);
    processPosition(s, { ...offset(HOME, 900, 0), accuracy: 5, time: 1, simulated: true, teleport: true }, true);
    expect(s.walk.total).toBe(0);
  });

  it('averages roughly one encounter per ~330 m', () => {
    const s = newGame('T', 'bard');
    let pos = HOME;
    let t = 0;
    let encounters = 0;
    processPosition(s, { ...pos, accuracy: 5, time: t }, true);
    for (let i = 0; i < 4000; i++) {
      pos = offset(pos, 10, 0);
      t += 7200; // 5 km/h
      if (processPosition(s, { ...pos, accuracy: 5, time: t }, true).encounter) encounters++;
    }
    const perKm = encounters / (s.walk.total / 1000);
    expect(perKm).toBeGreaterThan(2);
    expect(perKm).toBeLessThan(4.5);
  });
});

/** Simple autopilot: use the first affordable damaging ability sometimes, otherwise attack. */
function autoplay(b: Battle, s: GameState, useAbilities: boolean): void {
  let guard = 0;
  while (b.phase !== 'over' && guard++ < 500) {
    if (b.phase === 'auto') {
      stepAuto(b, s);
      continue;
    }
    const actor = current(b)!;
    const target = b.enemies.find(alive)!;
    const ch = actor.char!;
    const abil = useAbilities ? unlockedAbilities(ch).find((id) => canAffordProxy(ch, id)) : undefined;
    if (abil && ['vlookup', 'hornBlast', 'leftOnRead', 'passiveAggressive', 'roadRage', 'replyAll'].includes(abil)) {
      act(b, s, { type: 'ability', id: abil, target: target.key });
    } else if (abil === 'takeTwo' && ch.cur.dignity < maxStats(ch).dignity * 0.5) {
      act(b, s, { type: 'ability', id: abil, target: actor.key });
    } else {
      act(b, s, { type: 'attack', target: target.key });
    }
  }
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

  it('defeat costs 30% coins and humiliates for 30 minutes', () => {
    const s = newGame('T', 'wizard');
    s.coins = 100;
    const now = 1_000_000;
    applyDefeat(s, now);
    expect(s.coins).toBe(70);
    expect(isHumiliated(s, now + 29 * 60000)).toBe(true);
    tick(s, now + 31 * 60000);
    expect(isHumiliated(s, now + 31 * 60000)).toBe(false);
    expect(s.player.cur.dignity).toBeGreaterThanOrEqual(Math.round(maxStats(s.player).dignity * 0.5));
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
  it('levels up and unlocks abilities at 3 and 5', () => {
    const c = createCharacter('T', 'wizard');
    expect(unlockedAbilities(c)).toHaveLength(1);
    const msgs = gainXp(c, 2000);
    expect(c.level).toBeGreaterThanOrEqual(5);
    expect(unlockedAbilities(c)).toHaveLength(3);
    expect(msgs.some((m) => m.includes('Reply All'))).toBe(true);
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
        near(4, { highway: 'bus_stop', name: 'Farmacia Comunale' }),
        near(5, { amenity: 'restaurant', name: 'Trattoria' }),
        near(6, { shop: 'ice_cream', name: 'Gelateria' }),
      ],
    };
    const pois = parseOverpass(json, HOME);
    const byId = Object.fromEntries(pois.map((p) => [p.id, p]));
    expect(byId['node/1']).toMatchObject({ type: 'guild', kind: 'Post office', name: 'Poste Italiane' });
    expect(byId['node/2']).toMatchObject({ type: 'alchemist', kind: 'Pharmacy', name: 'Farmacia Centrale' });
    expect(byId['node/3']).toMatchObject({ type: 'travel', kind: 'Bus stop', name: 'Stop: Poste' });
    expect(restProfile(byId['node/5'].kind).restore.dignity).toBe(1);
    expect(byId['node/5']).toMatchObject({ type: 'tavern', kind: 'Restaurant' });
    expect(byId['node/6']).toMatchObject({ type: 'tavern', kind: 'Ice cream' });
    expect(byId['node/4']).toMatchObject({ type: 'travel', kind: 'Bus stop', name: 'Stop: Farmacia Comunale' });
  });
});

describe('tavern rest profiles', () => {
  it('each kind has a signature resource but restores everything a bit', () => {
    for (const p of [...Object.values(REST_PROFILES), restProfile(undefined)]) {
      const v = Object.values(p.restore);
      expect(Math.min(...v)).toBeGreaterThanOrEqual(0.4);
      expect(Math.max(...v)).toBeLessThanOrEqual(1);
    }
    expect(restProfile('Bar').restore.caffeine).toBe(1);
    expect(restProfile('Pub').restore.patience).toBe(1);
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
    expect(questKindOrder(undefined).sort()).toEqual(['delivery', 'errands', 'pestControl', 'zoneClearing']);
    let pubFights = 0;
    for (let i = 0; i < 400; i++) if (['pestControl', 'zoneClearing'].includes(questKindOrder('Pub')[0])) pubFights++;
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
