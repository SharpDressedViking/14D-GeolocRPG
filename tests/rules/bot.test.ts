import { describe, expect, it } from 'vitest';
import { chooseAction, DAMAGE_COEFFS } from '../bot';
import { createCharacter, createUnique, maxStats } from '../../src/character';
import { abilityCost, startBattle, stepAuto, type Battle } from '../../src/combat';
import { ABILITIES, TALENT_IDS } from '../../src/data/talents';
import { newGame } from '../../src/state';

function toInput(b: Battle, s: ReturnType<typeof newGame>) {
  while (b.phase === 'auto') stepAuto(b, s);
}

describe('DES-79 automated player (bot)', () => {
  it('matches the exact DES-79 coefficient table and covers every damaging ability except sideEffects', () => {
    expect(DAMAGE_COEFFS).toEqual({
      roadRage: 3.3,
      towTruck: 1.2,
      hornBlast: 1.4,
      rushHour: 1.6,
      unexpectedItem: 0.95,
      skipQueue: 1.9,
      leftOnRead: 2,
      cartRam: 2.1,
      clearanceSale: 1.3,
      firstAidKit: 1,
      compliment: 3.3,
      vlookup: 2.3,
      perMyLastEmail: 2,
      anecdote: 1.1,
      replyAll: 1.3,
      wellActually: 1.65,
      source: 0.8,
      wallOfText: 2.5,
      pointOfOrder: 1.6,
      readMinutes: 1.6,
    });
    const damaging = Object.values(ABILITIES)
      .filter((a) => a.type && a.id !== 'sideEffects')
      .map((a) => a.id);
    for (const id of damaging) {
      expect(DAMAGE_COEFFS[id], `missing coefficient for ${id}`).toBeTypeOf('number');
    }
    expect(DAMAGE_COEFFS.sideEffects).toBeUndefined();
  });

  it('rule 1: uses secondCall when a party member is KO (and only once)', () => {
    const s = newGame('P', 'warrior');
    const chair = createUnique('committeeChair', 26);
    s.companions.push(chair);
    s.player.cur.dignity = 0;
    const b = startBattle(s, [{ id: 'pigeon', level: 10 }, { id: 'salesman', level: 10 }]);
    const actor = b.party[1];
    expect(chooseAction(b, actor)).toEqual({ type: 'ability', id: 'secondCall' });
    actor.uses = { secondCall: 1 };
    expect(chooseAction(b, actor)).toEqual({ type: 'ability', id: 'adjourned' });
  });

  it('rule 2: uses adjourned when at least two enemies stand (and only once)', () => {
    const s = newGame('P', 'warrior');
    const chair = createUnique('committeeChair', 26);
    s.companions.push(chair);
    const b2 = startBattle(s, [{ id: 'pigeon', level: 10 }, { id: 'salesman', level: 10 }]);
    expect(chooseAction(b2, b2.party[1])).toEqual({ type: 'ability', id: 'adjourned' });
    b2.party[1].uses = { adjourned: 1 };
    expect(chooseAction(b2, b2.party[1])).not.toEqual({ type: 'ability', id: 'adjourned' });
    const b1 = startBattle(s, [{ id: 'pigeon', level: 10 }]);
    expect(chooseAction(b1, b1.party[1])).not.toEqual({ type: 'ability', id: 'adjourned' });
  });

  it('rule 3: heals group when 2+ standing are <65%, or lowest when <45%, respecting order and boundaries', () => {
    const s = newGame('P', 'cleric');
    s.player.talents.push('groupPharmacy', 'toast', 'motionCarried');
    const comp = createCharacter('C', 'barbarian', 10);
    s.companions.push(comp);
    s.player.cur = { ...maxStats(s.player) };
    comp.cur = { ...maxStats(comp) };
    const pMax = maxStats(s.player).dignity;
    const cMax = maxStats(comp).dignity;

    // 2 standing below 0.65 -> groupPharmacy over toast/motionCarried
    s.player.cur.dignity = Math.floor(pMax * 0.64);
    comp.cur.dignity = Math.floor(cMax * 0.64);
    const b = startBattle(s, [{ id: 'pigeon', level: 1 }]);
    b.round = 5;
    expect(chooseAction(b, b.party[0])).toEqual({ type: 'ability', id: 'groupPharmacy' });

    // Boundary: exactly 0.65 is NOT < 0.65 -> no group heal
    s.player.cur.dignity = pMax;
    comp.cur.dignity = cMax;
    b.party[0].char!.cur.dignity = Math.ceil(pMax * 0.65);
    b.party[1].char!.cur.dignity = Math.ceil(cMax * 0.65);
    expect(chooseAction(b, b.party[0]).type).toBe('attack');

    // Only one below 0.45 -> prefers takeTwo targeting the lowest
    b.party[0].char!.cur.dignity = pMax;
    b.party[1].char!.cur.dignity = Math.floor(cMax * 0.44);
    expect(chooseAction(b, b.party[0])).toEqual({ type: 'ability', id: 'takeTwo', target: b.party[1].key });

    // Boundary: 0.45 is NOT < 0.45 -> no single heal
    b.party[1].char!.cur.dignity = Math.ceil(cMax * 0.45);
    expect(chooseAction(b, b.party[0]).type).toBe('attack');

    // handSanitizer is never chosen
    const sSan = newGame('S', 'cleric');
    sSan.player.talents = ['handSanitizer'];
    sSan.player.cur = { ...maxStats(sSan.player), dignity: Math.floor(maxStats(sSan.player).dignity * 0.3) };
    const bSan = startBattle(sSan, [{ id: 'pigeon', level: 1 }]);
    bSan.round = 5;
    expect(chooseAction(bSan, bSan.party[0])).toEqual({ type: 'attack', target: bSan.enemies[0].key });
  });

  it('rule 4: taunts with commentWar/wellActually respecting all conditions and boundaries', () => {
    const s = newGame('P', 'warrior');
    s.player.talents.push('commentWar', 'wellActually');
    const comp = createCharacter('C', 'cleric', 10);
    s.companions.push(comp);
    const pMax = maxStats(s.player).dignity;
    const cMax = maxStats(comp).dignity;
    s.player.cur = { ...maxStats(s.player) };
    comp.cur = { ...maxStats(comp), dignity: Math.floor(cMax * 0.59) };
    const b = startBattle(s, [{ id: 'pigeon', level: 1 }, { id: 'salesman', level: 10 }]);
    b.round = 5;
    expect(chooseAction(b, b.party[0])).toEqual({ type: 'ability', id: 'commentWar' });

    // If spotlight lasts > 1 turn, does not re-taunt
    b.party[0].statuses.spotlight = 2;
    expect(chooseAction(b, b.party[0])).not.toEqual({ type: 'ability', id: 'commentWar' });
    b.party[0].statuses.spotlight = 1;
    expect(chooseAction(b, b.party[0])).toEqual({ type: 'ability', id: 'commentWar' });
    delete b.party[0].statuses.spotlight;

    // Boundary: worst quota >= 0.6 -> no taunt
    b.party[1].char!.cur.dignity = Math.ceil(cMax * 0.6);
    expect(chooseAction(b, b.party[0])).not.toEqual({ type: 'ability', id: 'commentWar' });
    b.party[1].char!.cur.dignity = Math.floor(cMax * 0.59);

    // Boundary: actor quota <= 0.3 -> no taunt
    b.party[0].char!.cur.dignity = Math.floor(pMax * 0.3);
    b.party[1].char!.cur.dignity = Math.floor(cMax * 0.2);
    expect(chooseAction(b, b.party[0])).not.toEqual({ type: 'ability', id: 'commentWar' });

    // Actor quota must be > worst quota
    b.party[0].char!.cur.dignity = Math.floor(pMax * 0.5);
    b.party[1].char!.cur.dignity = Math.floor(cMax * 0.55);
    expect(chooseAction(b, b.party[0])).not.toEqual({ type: 'ability', id: 'commentWar' });

    // wellActually targets lowest HP enemy when commentWar is unavailable
    const s2 = newGame('W', 'wizard');
    s2.player.talents.push('wellActually');
    const comp2 = createCharacter('C2', 'cleric', 10);
    s2.companions.push(comp2);
    s2.player.cur = { ...maxStats(s2.player) };
    comp2.cur = { ...maxStats(comp2), dignity: Math.floor(maxStats(comp2).dignity * 0.5) };
    const b2 = startBattle(s2, [{ id: 'pigeon', level: 1 }, { id: 'salesman', level: 10 }]);
    b2.round = 5;
    const minEnemy = b2.enemies.reduce((a, e) => (e.hp < a.hp ? e : a), b2.enemies[0]);
    expect(chooseAction(b2, b2.party[0])).toEqual({ type: 'ability', id: 'wellActually', target: minEnemy.key });

    // Solo party (standing.length < 2) -> no taunt
    const sSolo = newGame('S', 'warrior');
    sSolo.player.talents.push('commentWar');
    sSolo.player.cur = { ...maxStats(sSolo.player) };
    const bSolo = startBattle(sSolo, [{ id: 'pigeon', level: 1 }]);
    bSolo.round = 5;
    expect(chooseAction(bSolo, bSolo.party[0])).not.toEqual({ type: 'ability', id: 'commentWar' });
  });

  it('rule 5: uses support on rounds 1-4 when prior ability count is even, targeting max HP enemy', () => {
    const s = newGame('P', 'wizard');
    s.player.talents = ['circularRef', 'doxxing', 'motionCarried', 'sideEffects'];
    s.player.cur = { ...maxStats(s.player) };
    const b = startBattle(s, [{ id: 'pigeon', level: 1 }, { id: 'salesman', level: 10 }]);
    toInput(b, s);
    b.round = 1;
    const maxEnemy = b.enemies.reduce((a, e) => (e.hp > a.hp ? e : a), b.enemies[0]);
    // motionCarried comes before circularRef in SUPPORT_ORDER
    expect(chooseAction(b, b.party[0])).toEqual({ type: 'ability', id: 'motionCarried' });
    b.party[0].uses = { motionCarried: 1, dummy: 1 }; // even count -> next unused support
    expect(chooseAction(b, b.party[0])).toEqual({ type: 'ability', id: 'circularRef', target: maxEnemy.key });
    // Odd count of used abilities skips rule 5
    b.party[0].uses = { motionCarried: 1, circularRef: 1, dummy: 1 };
    const oddAction = chooseAction(b, b.party[0]);
    expect(oddAction.type === 'ability' ? oddAction.id : '').not.toBe('doxxing');
    // Round 5 skips rule 5 even with even count
    b.round = 5;
    b.party[0].uses = {};
    expect(chooseAction(b, b.party[0]).type).toBe('attack');
    // sideEffects is reachable via rule 5 when others are used
    b.round = 4;
    b.party[0].uses = { motionCarried: 1, circularRef: 1, doxxing: 1, dummy: 1 };
    expect(chooseAction(b, b.party[0])).toEqual({ type: 'ability', id: 'sideEffects', target: maxEnemy.key });
  });

  it('rule 6: picks highest-scoring attack, handles leadedFuel/pivotTable/allEnemies, and applies exclusions', () => {
    const eqAttrs = { audacity: 10, reflexes: 10, thickSkin: 10, bureaucratese: 10, streetSmarts: 10, smallTalk: 10 };
    // Picks highest coefficient (wallOfText 2.5 over source 0.8), targeting lowest HP enemy
    const s = newGame('W', 'wizard');
    s.player.level = 12;
    s.player.talents = ['source', 'wallOfText'];
    s.player.cur = { ...maxStats(s.player) };
    const b = startBattle(s, [{ id: 'pigeon', level: 1 }, { id: 'salesman', level: 10 }]);
    b.round = 5;
    const minEnemy = b.enemies.reduce((a, e) => (e.hp < a.hp ? e : a), b.enemies[0]);
    expect(chooseAction(b, b.party[0])).toEqual({ type: 'ability', id: 'wallOfText', target: minEnemy.key });

    // allEnemies multiplies by standing enemy count (rushHour 1.6 * 2 = 3.2 > skipQueue 1.9)
    const sAoe = newGame('B', 'rogue');
    sAoe.player.level = 12;
    sAoe.player.attrs = { ...eqAttrs, bureaucratese: 10 };
    sAoe.player.talents = ['rushHour', 'skipQueue'];
    sAoe.player.cur = { ...maxStats(sAoe.player) };
    const bAoe2 = startBattle(sAoe, [{ id: 'pigeon', level: 1 }, { id: 'salesman', level: 10 }]);
    bAoe2.round = 5;
    expect(chooseAction(bAoe2, bAoe2.party[0])).toEqual({ type: 'ability', id: 'rushHour' });
    const bAoe1 = startBattle(sAoe, [{ id: 'pigeon', level: 1 }]);
    bAoe1.round = 5;
    expect(chooseAction(bAoe1, bAoe1.party[0])).toEqual({ type: 'ability', id: 'skipQueue', target: bAoe1.enemies[0].key });

    // leadedFuel boosts plain attack (1.1) to tie firstAidKit (physical 1 * 1.1 = 1.1) -> plain attack wins tie
    const sFuel = newGame('F', 'warrior');
    sFuel.player.level = 10;
    sFuel.player.attrs = { audacity: 10, reflexes: 10, thickSkin: 10, bureaucratese: 10, streetSmarts: 10, smallTalk: 10 };
    sFuel.player.talents = ['leadedFuel', 'firstAidKit'];
    sFuel.player.cur = { ...maxStats(sFuel.player) };
    const bFuel2 = startBattle(sFuel, [{ id: 'pigeon', level: 1 }]);
    bFuel2.round = 5;
    expect(chooseAction(bFuel2, bFuel2.party[0])).toEqual({ type: 'attack', target: bFuel2.enemies[0].key });

    // pivotTable boosts mental ability: source (0.8 * 1.15 = 0.92) vs plain (1.0), and replyAll (1.3 * 1.15 = 1.495) > hornBlast (1.4)
    const sPiv = newGame('P', 'wizard');
    sPiv.player.level = 10;
    sPiv.player.attrs = { audacity: 10, reflexes: 10, thickSkin: 10, bureaucratese: 10, streetSmarts: 10, smallTalk: 10 };
    sPiv.player.talents = ['replyAll', 'hornBlast'];
    sPiv.player.cur = { ...maxStats(sPiv.player) };
    const bNoPiv = startBattle(sPiv, [{ id: 'pigeon', level: 1 }]);
    bNoPiv.round = 5;
    expect(chooseAction(bNoPiv, bNoPiv.party[0])).toEqual({ type: 'ability', id: 'hornBlast', target: bNoPiv.enemies[0].key });
    sPiv.player.talents.push('pivotTable');
    const bWithPiv = startBattle(sPiv, [{ id: 'pigeon', level: 1 }]);
    bWithPiv.round = 5;
    expect(chooseAction(bWithPiv, bWithPiv.party[0])).toEqual({ type: 'ability', id: 'replyAll' });

    // Patience ability excluded when actor knows takeTwo and couldn't afford takeTwo after
    const sPat = newGame('C', 'cleric');
    sPat.player.level = 10;
    sPat.player.talents.push('sideEffects', 'vlookup');
    sPat.player.cur = { ...maxStats(sPat.player) };
    const takeTwoCost = abilityCost(sPat.player, 'takeTwo').patience;
    sPat.player.cur.patience = takeTwoCost + 1;
    const bPat = startBattle(sPat, [{ id: 'pigeon', level: 10 }]);
    bPat.round = 5;
    expect(chooseAction(bPat, bPat.party[0])).toEqual({ type: 'attack', target: bPat.enemies[0].key });

    // roadRage excluded when Dignity would drop below 35% (e.g. to 32%) and estimated dmg < target HP
    const sRr = newGame('B', 'barbarian');
    sRr.player.level = 1;
    const mRr = maxStats(sRr.player);
    const rrCost = abilityCost(sRr.player, 'roadRage').dignity;
    sRr.player.cur = { ...mRr, dignity: Math.floor(mRr.dignity * 0.32) + rrCost };
    const bRr = startBattle(sRr, [{ id: 'attendant', level: 10 }]);
    expect(chooseAction(bRr, bRr.party[0])).toEqual({ type: 'attack', target: bRr.enemies[0].key });

    // roadRage NOT excluded when target HP is below estimated damage (lethal)
    const bRrLethal = startBattle(sRr, [{ id: 'pigeon', level: 1 }]);
    bRrLethal.enemies[0].hp = 1;
    expect(chooseAction(bRrLethal, bRrLethal.party[0])).toEqual({
      type: 'ability',
      id: 'roadRage',
      target: bRrLethal.enemies[0].key,
    });
  });

  it('breaks exact score ties by data/talents.ts order regardless of learning order', () => {
    const idxA = TALENT_IDS.indexOf('leftOnRead');
    const idxB = TALENT_IDS.indexOf('perMyLastEmail');
    expect(idxA).toBeGreaterThanOrEqual(0);
    expect(idxB).toBeGreaterThanOrEqual(0);
    const expectedFirst = idxA < idxB ? 'leftOnRead' : 'perMyLastEmail';
    const other = idxA < idxB ? 'perMyLastEmail' : 'leftOnRead';

    const attrs = { audacity: 10, reflexes: 10, thickSkin: 10, bureaucratese: 10, streetSmarts: 10, smallTalk: 10 };
    const s1 = newGame('A', 'cleric');
    s1.player.level = 12;
    s1.player.attrs = { ...attrs };
    s1.player.talents = [expectedFirst, other];
    s1.player.cur = { ...maxStats(s1.player) };

    const s2 = newGame('B', 'cleric');
    s2.player.level = 12;
    s2.player.attrs = { ...attrs };
    s2.player.talents = [other, expectedFirst]; // reversed learning order!
    s2.player.cur = { ...maxStats(s2.player) };

    const b1 = startBattle(s1, [{ id: 'pigeon', level: 1 }]);
    const b2 = startBattle(s2, [{ id: 'pigeon', level: 1 }]);
    b1.round = 5;
    b2.round = 5;
    const act1 = chooseAction(b1, b1.party[0]);
    const act2 = chooseAction(b2, b2.party[0]);
    expect(act1).toEqual({ type: 'ability', id: expectedFirst, target: b1.enemies[0].key });
    expect(act2).toEqual({ type: 'ability', id: expectedFirst, target: b2.enemies[0].key });
  });
});
