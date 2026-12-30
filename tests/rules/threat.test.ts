import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCharacter, maxStats } from '../../src/character';
import { act, ROUND_TIME, startBattle, STATUS_INFO, stepAuto, targetOdds, THREAT_ROUNDS } from '../../src/combat';
import { ENEMIES } from '../../src/data/enemies';
import { ABILITIES } from '../../src/data/talents';
import { setLang, tr } from '../../src/i18n';
import { newGame } from '../../src/state';
import { rand, setRng } from '../../src/util';

afterEach(() => {
  vi.restoreAllMocks();
  setRng(Math.random);
  setLang('en');
});

describe('DES-81 threat and target selection', () => {
  it('INV-29: with 2, 3, or 4 living members every member has odds > 0 and < 1, even while drawing aggro', () => {
    for (const size of [2, 3, 4]) {
      const s = newGame('Tank', 'warrior');
      while (s.companions.length < size - 1) {
        s.companions.push(createCharacter(`C${s.companions.length}`, 'rogue', 5));
      }
      const b = startBattle(s, [{ id: 'pigeon', level: 5 }]);
      b.party[0].statuses.taunt = 2;
      b.party[0].statuses.spotlight = 2;
      b.party[0].threat = [{ at: b.time, value: 50, draw: true }];
      const odds = targetOdds(b, 'e0');
      const vals = Object.values(odds);
      expect(vals).toHaveLength(size);
      expect(vals.reduce((a, x) => a + x, 0)).toBeCloseTo(1, 6);
      for (const v of vals) {
        expect(v).toBeGreaterThan(0);
        expect(v).toBeLessThan(1);
      }
    }
  });

  it('obeys exact targetOdds formula: factor 2, min denom 0.5, k, a=10, and lowProfile', () => {
    const s = newGame('A', 'warrior');
    s.companions.push(createCharacter('B', 'warrior', 1));
    s.player.cur.dignity = maxStats(s.player).dignity;
    s.companions[0].cur.dignity = maxStats(s.companions[0]).dignity;

    const key = 'testFormulaEnemy';
    ENEMIES[key] = {
      id: key,
      name: 'Formula Bot',
      plural: 'Formula Bots',
      icon: '🤖',
      hp: 200,
      power: 20,
      defense: 0,
      speed: 10,
      xp: 10,
      tier: 1,
      line: '...',
      special: { name: 'Wait', chance: 0, damageMult: 0 },
    };
    try {
      const b = startBattle(s, [{ id: key, level: 1 }]);
      b.time = 1000;

      // 1. Factor 2 (not 4): threat = [1, 0], denom = max(0.5, 1) = 1 -> weights [3, 1] -> [0.75, 0.25]
      b.party[0].threat = [{ at: b.time, value: 1 }];
      b.party[1].threat = [];
      let odds = targetOdds(b, 'e0');
      expect(odds.p0).toBeCloseTo(0.75, 6);
      expect(odds.p1).toBeCloseTo(0.25, 6);

      // 2. Min denom 0.5 (not raw sum 0.1): threat = [0.1, 0] -> denom = 0.5 -> weights [1.4, 1]
      b.party[0].threat = [{ at: b.time, value: 0.1 }];
      odds = targetOdds(b, 'e0');
      expect(odds.p0).toBeCloseTo(1.4 / 2.4, 6);
      expect(odds.p1).toBeCloseTo(1 / 2.4, 6);

      // 3. k = 1 when hp <= 0.9 * enemyPower, 0 when above
      const ep = b.enemies[0].powerMult! * (Math.round(20 * 1) + 2);
      const kThresh = Math.floor(0.9 * ep);
      b.party[0].threat = [];
      b.party[1].threat = [];
      s.player.cur.dignity = kThresh;
      odds = targetOdds(b, 'e0');
      expect(odds.p0).toBeCloseTo(2 / 3, 6);
      expect(odds.p1).toBeCloseTo(1 / 3, 6);
      s.player.cur.dignity = kThresh + 1;
      odds = targetOdds(b, 'e0');
      expect(odds.p0).toBeCloseTo(0.5, 6);
      expect(odds.p1).toBeCloseTo(0.5, 6);
      s.player.cur.dignity = maxStats(s.player).dignity;

      // 4. a = 10 for taunt or spotlight (not 3, not huge)
      b.party[0].statuses.taunt = 2;
      odds = targetOdds(b, 'e0');
      expect(odds.p0).toBeCloseTo(10 / 11, 6);
      expect(odds.p1).toBeCloseTo(1 / 11, 6);
      delete b.party[0].statuses.taunt;

      b.party[0].statuses.spotlight = 2;
      odds = targetOdds(b, 'e0');
      expect(odds.p0).toBeCloseTo(10 / 11, 6);
      expect(odds.p1).toBeCloseTo(1 / 11, 6);
      delete b.party[0].statuses.spotlight;

      // 5. lowProfile (airpod gives gearMult = 1 -> l = max(0.25, 1 - 0.5*1) = 0.5)
      s.player.accessory = { uid: 'g1', base: 'airpod', ilvl: 1, rarity: 'standard', affixes: [] };
      odds = targetOdds(b, 'e0');
      expect(odds.p0).toBeCloseTo(0.5 / 1.5, 6);
      expect(odds.p1).toBeCloseTo(1 / 1.5, 6);
    } finally {
      delete ENEMIES[key];
    }
  });

  it('ignores threat entries older than THREAT_ROUNDS (3) * ROUND_TIME', () => {
    expect(THREAT_ROUNDS).toBe(3);
    const s = newGame('A', 'warrior');
    s.companions.push(createCharacter('B', 'warrior', 1));
    const b = startBattle(s, [{ id: 'pigeon', level: 1 }]);
    b.time = 10000;

    // Exactly at boundary counts
    b.party[0].threat = [{ at: b.time - THREAT_ROUNDS * ROUND_TIME, value: 1 }];
    b.party[1].threat = [];
    expect(targetOdds(b, 'e0').p0).toBeCloseTo(0.75, 6);

    // 1 tick older than 3 rounds (and well within 6 rounds) does NOT count
    b.party[0].threat = [{ at: b.time - THREAT_ROUNDS * ROUND_TIME - 1, value: 10 }];
    expect(targetOdds(b, 'e0').p0).toBeCloseTo(0.5, 6);

    b.party[0].threat = [{ at: b.time - 4 * ROUND_TIME, value: 10 }];
    expect(targetOdds(b, 'e0').p0).toBeCloseTo(0.5, 6);
  });

  it('draw aggro abilities halve others non-draw threat, replace own draw entry with 0.5, and never force enemies', () => {
    const abilities: Array<{ id: string; cls: 'barbarian' | 'warrior' | 'cleric' }> = [
      { id: 'doubleParking', cls: 'barbarian' },
      { id: 'wellActually', cls: 'warrior' },
      { id: 'commentWar', cls: 'warrior' },
    ];
    for (const { id, cls } of abilities) {
      const s = newGame('T', cls);
      s.player.talents = [id];
      s.player.cur.caffeine = 200;
      s.player.cur.patience = 200;
      s.companions.push(createCharacter('DPS', 'rogue', 5));
      const b = startBattle(s, [{ id: 'pigeon', level: 5 }]);
      b.party[1].threat = [
        { at: b.time, value: 2 },
        { at: b.time, value: 0.5, draw: true },
      ];
      b.party[0].threat = [{ at: b.time, value: 0.5, draw: true }];
      b.actor = 'p0';
      b.phase = 'input';
      b.skip = undefined;
      act(b, s, { type: 'ability', id, target: 'e0' });
      expect(b.party[1].threat[0].value, `${id} halves other non-draw`).toBeCloseTo(1, 5);
      expect(b.party[1].threat[1].value, `${id} keeps other draw`).toBeCloseTo(0.5, 5);
      const ownDraws = (b.party[0].threat ?? []).filter((e) => e.draw);
      expect(ownDraws, `${id} single own draw`).toHaveLength(1);
      expect(ownDraws[0].value).toBe(0.5);
      const odds = targetOdds(b, 'e0');
      expect(odds.p0, `${id} does not force`).toBeLessThan(1);
      expect(odds.p1, `${id} keeps other reachable`).toBeGreaterThan(0);
    }
  });

  it('adds threat for every DES-81 event: useful damage, actual heal, debuff, stun, adjourned, and securityTagTrap', () => {
    // 1. Damage: useful damage / avg maxHp of ALL enemies (including KO'd)
    const s = newGame('A', 'cleric');
    s.player.talents = ['takeTwo', 'sideEffects', 'adjourned'];
    s.player.cur.caffeine = 200;
    s.player.cur.patience = 200;
    const ally = createCharacter('B', 'warrior', 5);
    s.companions.push(ally);
    const b = startBattle(s, [{ id: 'pigeon', level: 1 }, { id: 'pigeon', level: 1 }]);
    const avgMax = (b.enemies[0].maxHp + b.enemies[1].maxHp) / 2;
    b.enemies[0].hp = 1;
    b.party[0].threat = [];
    b.actor = 'p0';
    b.phase = 'input';
    b.skip = undefined;
    act(b, s, { type: 'attack', target: 'e0' });
    expect(b.party[0].threat!.reduce((sum, e) => sum + e.value, 0)).toBeCloseTo(1 / avgMax, 5);

    // 2. Heal: actual recovery / target maxHp (0 at full HP, positive when wounded)
    const mAlly = maxStats(ally).dignity;
    ally.cur.dignity = mAlly;
    b.party[0].threat = [];
    b.actor = 'p0';
    b.phase = 'input';
    b.skip = undefined;
    act(b, s, { type: 'ability', id: 'takeTwo', target: 'p1' });
    expect(b.party[0].threat).toHaveLength(0);

    ally.cur.dignity = Math.max(1, mAlly - 10);
    b.party[0].threat = [];
    b.actor = 'p0';
    b.phase = 'input';
    b.skip = undefined;
    act(b, s, { type: 'ability', id: 'takeTwo', target: 'p1' });
    expect(b.party[0].threat!.reduce((sum, e) => sum + e.value, 0)).toBeCloseTo(10 / mAlly, 5);

    // 3. Debuff: 0.25 per debuff applied (sideEffects applies poisoned + exhaustion = 0.5)
    b.party[0].threat = [];
    b.actor = 'p0';
    b.phase = 'input';
    b.skip = undefined;
    act(b, s, { type: 'ability', id: 'sideEffects', target: 'e1' });
    expect(b.party[0].threat!.reduce((sum, e) => sum + e.value, 0)).toBeCloseTo(0.5, 5);

    // 4. adjourned: 0.25 per enemy stunned (check log & threat since advance() may tick the next enemy's stun immediately)
    const bAdj = startBattle(s, [{ id: 'pigeon', level: 1 }, { id: 'pigeon', level: 1 }]);
    bAdj.party[0].threat = [];
    bAdj.actor = 'p0';
    bAdj.phase = 'input';
    bAdj.skip = undefined;
    setRng(() => 0); // guarantees both stuns succeed
    act(bAdj, s, { type: 'ability', id: 'adjourned' });
    expect(bAdj.log.filter((l) => l.includes('leaves for the day'))).toHaveLength(2);
    expect(bAdj.party[0].threat!.reduce((sum, e) => sum + e.value, 0)).toBeCloseTo(0.5, 5);
    setRng(Math.random);

    // 5. Normal stun ability: +0.25 on success, +0 on fail (subtract damage threat)
    const sStun = newGame('S', 'bard');
    sStun.player.talents = ['anecdote'];
    sStun.player.cur.patience = 200;
    const bStun = startBattle(sStun, [{ id: 'pigeon', level: 1 }]);
    bStun.enemies[0].hp = 10000;
    bStun.enemies[0].maxHp = 10000;
    bStun.party[0].threat = [];
    bStun.actor = 'p0';
    bStun.phase = 'input';
    bStun.skip = undefined;
    setRng(() => 0); // stun succeeds
    act(bStun, sStun, { type: 'ability', id: 'anecdote', target: 'e0' });
    expect(bStun.log.some((l) => l.includes('trapped in an anecdote'))).toBe(true);
    expect(bStun.party[0].threat!.some((e) => Math.abs(e.value - 0.25) < 1e-6)).toBe(true);

    const sStunFail = newGame('S2', 'bard');
    sStunFail.player.talents = ['anecdote'];
    sStunFail.player.cur.caffeine = 200;
    sStunFail.player.cur.patience = 200;
    const bStunFail = startBattle(sStunFail, [{ id: 'pigeon', level: 1 }]);
    bStunFail.enemies[0].hp = 10000;
    bStunFail.enemies[0].maxHp = 10000;
    bStunFail.party[0].threat = [];
    bStunFail.actor = 'p0';
    bStunFail.phase = 'input';
    bStunFail.skip = undefined;
    setRng(() => 0.99); // stun fails
    act(bStunFail, sStunFail, { type: 'ability', id: 'anecdote', target: 'e0' });
    expect(bStunFail.log.join('\n')).toContain('mm-hm');
    expect(bStunFail.party[0].threat!.some((e) => Math.abs(e.value - 0.25) < 1e-6)).toBe(false);

    // 6. securityTagTrap stun adds 0.25 threat to the tagged member (R6/R-10)
    const sTag = newGame('R', 'rogue');
    sTag.player.talents = ['securityTagTrap'];
    const bTag = startBattle(sTag, [{ id: 'pigeon', level: 1 }]);
    bTag.party[0].threat = [];
    bTag.party[0].statuses.tagged = 3;
    bTag.enemies[0].hp = 500;
    bTag.enemies[0].maxHp = 500;
    bTag.actor = 'e0';
    bTag.phase = 'auto';
    bTag.skip = undefined;
    setRng(() => 0.99); // basic attack, no dodge/crit
    stepAuto(bTag, sTag);
    expect(bTag.enemies[0].statuses.stunned).toBeTruthy();
    expect(bTag.party[0].threat!.reduce((sum, e) => sum + e.value, 0)).toBeCloseTo(0.25, 5);
    expect(typeof rand()).toBe('number');
  });

  it('excludes DES-81 non-threat sources: class heals, items, thorns/reflect, and poison ticks', () => {
    // 1. Bard 2% start-of-turn class heal adds NO threat
    const sBard = newGame('Bard', 'bard');
    const bardStartHp = Math.max(1, maxStats(sBard.player).dignity - 20);
    sBard.player.cur.dignity = bardStartHp;
    sBard.inventory.espresso = 10;
    const bBard = startBattle(sBard, [{ id: 'pigeon', level: 1 }]);
    bBard.enemies[0].hp = 500;
    bBard.enemies[0].maxHp = 500;
    bBard.party[0].threat = [];
    // Advance until Bard gets a fresh turn so beginTurn triggers Bard 2% heal
    for (let i = 0; i < 6 && sBard.player.cur.dignity === bardStartHp; i++) {
      if (bBard.phase === 'auto') {
        bBard.skip = 'wait';
        stepAuto(bBard, sBard);
      } else if (bBard.phase === 'input') {
        act(bBard, sBard, { type: 'item', id: 'espresso', target: 'p0' });
      }
    }
    expect(sBard.player.cur.dignity).toBeGreaterThan(bardStartHp);
    expect(bBard.party[0].threat).toHaveLength(0);

    // 2. Rogue KO heal adds NO threat beyond the damage itself
    const sRogue = newGame('Rogue', 'rogue');
    sRogue.player.cur.dignity = Math.max(1, maxStats(sRogue.player).dignity - 30);
    const bRogue = startBattle(sRogue, [{ id: 'pigeon', level: 1 }, { id: 'pigeon', level: 1 }]);
    const avgMax = (bRogue.enemies[0].maxHp + bRogue.enemies[1].maxHp) / 2;
    bRogue.enemies[0].hp = 1;
    bRogue.party[0].threat = [];
    bRogue.actor = 'p0';
    bRogue.phase = 'input';
    bRogue.skip = undefined;
    act(bRogue, sRogue, { type: 'attack', target: 'e0' });
    expect(bRogue.party[0].threat!.reduce((sum, e) => sum + e.value, 0)).toBeCloseTo(1 / avgMax, 5);

    // 3. Item heal adds NO threat
    const sItem = newGame('Healer', 'warrior');
    sItem.player.cur.dignity = Math.max(1, maxStats(sItem.player).dignity - 20);
    sItem.inventory.croissant = 1;
    const bItem = startBattle(sItem, [{ id: 'pigeon', level: 1 }]);
    bItem.party[0].threat = [];
    bItem.actor = 'p0';
    bItem.phase = 'input';
    bItem.skip = undefined;
    act(bItem, sItem, { type: 'item', id: 'croissant', target: 'p0' });
    expect(bItem.party[0].threat).toHaveLength(0);

    // 4. Reflect damage (bullBar) adds NO threat
    const sThorns = newGame('Tank', 'barbarian');
    sThorns.player.talents = ['bullBar'];
    const bThorns = startBattle(sThorns, [{ id: 'pigeon', level: 1 }]);
    bThorns.party[0].threat = [];
    bThorns.enemies[0].hp = 500;
    bThorns.enemies[0].maxHp = 500;
    bThorns.actor = 'e0';
    bThorns.phase = 'auto';
    bThorns.skip = undefined;
    vi.spyOn(Math, 'random').mockReturnValue(0.99);
    stepAuto(bThorns, sThorns);
    expect(bThorns.enemies[0].hp).toBeLessThan(500);
    expect(bThorns.party[0].threat).toHaveLength(0);

    // 5. Poison tick damage on enemy (runs in beginTurn) adds NO threat
    const sPoison = newGame('P', 'cleric');
    sPoison.inventory.espresso = 10;
    const bPoison = startBattle(sPoison, [{ id: 'pigeon', level: 1 }]);
    bPoison.party[0].threat = [];
    bPoison.enemies[0].hp = 500;
    bPoison.enemies[0].maxHp = 500;
    bPoison.enemies[0].statuses.poisoned = 2;
    bPoison.enemies[0].poison = 10;
    bPoison.actor = 'p0';
    bPoison.phase = 'input';
    bPoison.skip = undefined;
    act(bPoison, sPoison, { type: 'item', id: 'espresso', target: 'p0' });
    for (let i = 0; i < 4 && bPoison.enemies[0].hp === 500; i++) {
      const phase: string = bPoison.phase;
      if (phase === 'auto') stepAuto(bPoison, sPoison);
      else if (phase === 'input') act(bPoison, sPoison, { type: 'item', id: 'espresso', target: 'p0' });
    }
    expect(bPoison.enemies[0].hp).toBeLessThan(500);
    expect(bPoison.party[0].threat).toHaveLength(0);
  });

  it('taunt/spotlight and draw-aggro texts describe increased likelihood in English and Italian', () => {
    expect(STATUS_INFO.taunt.desc).toBe('Draws most attacks, damage taken -60%');
    expect(STATUS_INFO.spotlight.desc).toBe('Enemies are much more likely to attack them');
    expect(ABILITIES.doubleParking.desc.toLowerCase()).toContain('draws most enemy attacks');
    expect(ABILITIES.wellActually.desc.toLowerCase()).toContain('draws most enemy attacks');
    expect(ABILITIES.commentWar.desc.toLowerCase()).toContain('draws most enemy attacks');

    setLang('it');
    expect(tr(STATUS_INFO.taunt.desc)).toBe('Attira quasi tutti gli attacchi, danni subiti -60%');
    expect(tr(STATUS_INFO.spotlight.desc)).toBe('I nemici lo attaccano molto più spesso');
    expect(tr(ABILITIES.doubleParking.desc).toLowerCase()).toContain('attira quasi tutti gli attacchi');
    expect(tr(ABILITIES.wellActually.desc).toLowerCase()).toContain('attira quasi tutti gli attacchi');
    expect(tr(ABILITIES.commentWar.desc).toLowerCase()).toContain('attira quasi tutti gli attacchi');
  });
});
