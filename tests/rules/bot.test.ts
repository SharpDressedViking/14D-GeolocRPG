import { describe, expect, it } from 'vitest';
import { chooseAction, DAMAGE_COEFFS } from '../bot';
import { createCharacter, createUnique, maxStats } from '../../src/character';
import { abilityCost, startBattle, stepAuto, type Battle } from '../../src/combat';
import { ABILITIES } from '../../src/data/talents';
import { newGame } from '../../src/state';

function toInput(b: Battle, s: ReturnType<typeof newGame>) {
  while (b.phase === 'auto') stepAuto(b, s);
}

describe('DES-79 automated player (bot)', () => {
  it('covers every damaging ability with a coefficient except sideEffects', () => {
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

  it('rule 2: uses adjourned when at least two enemies stand', () => {
    const s = newGame('P', 'warrior');
    const chair = createUnique('committeeChair', 26);
    s.companions.push(chair);
    const b2 = startBattle(s, [{ id: 'pigeon', level: 10 }, { id: 'salesman', level: 10 }]);
    expect(chooseAction(b2, b2.party[1])).toEqual({ type: 'ability', id: 'adjourned' });
    const b1 = startBattle(s, [{ id: 'pigeon', level: 10 }]);
    expect(chooseAction(b1, b1.party[1])).not.toEqual({ type: 'ability', id: 'adjourned' });
  });

  it('rule 3: heals group when 2+ standing are <65%, or lowest when <45%', () => {
    const s = newGame('P', 'cleric');
    s.player.talents.push('groupPharmacy', 'toast');
    const comp = createCharacter('C', 'barbarian', 10);
    s.companions.push(comp);
    s.player.cur = { ...maxStats(s.player) };
    comp.cur = { ...maxStats(comp) };
    s.player.cur.dignity = Math.floor(maxStats(s.player).dignity * 0.6);
    comp.cur.dignity = Math.floor(maxStats(comp).dignity * 0.5);
    const b = startBattle(s, [{ id: 'pigeon', level: 1 }]);
    expect(chooseAction(b, b.party[0])).toEqual({ type: 'ability', id: 'groupPharmacy' });

    // Only one below 45% -> prefers takeTwo targeting the lowest
    s.player.cur.dignity = maxStats(s.player).dignity;
    comp.cur.dignity = Math.floor(maxStats(comp).dignity * 0.4);
    expect(chooseAction(b, b.party[0])).toEqual({ type: 'ability', id: 'takeTwo', target: b.party[1].key });
  });

  it('rule 4: taunts with commentWar/wellActually under spotlight and hp conditions', () => {
    const s = newGame('P', 'warrior');
    s.player.talents.push('commentWar');
    const comp = createCharacter('C', 'cleric', 10);
    s.companions.push(comp);
    s.player.cur = { ...maxStats(s.player) };
    comp.cur = { ...maxStats(comp) };
    comp.cur.dignity = Math.floor(maxStats(comp).dignity * 0.55);
    const b = startBattle(s, [{ id: 'pigeon', level: 1 }]);
    b.round = 5;
    expect(chooseAction(b, b.party[0])).toEqual({ type: 'ability', id: 'commentWar' });
    // If spotlight lasts > 1 turn, does not re-taunt
    b.party[0].statuses.spotlight = 2;
    expect(chooseAction(b, b.party[0])).not.toEqual({ type: 'ability', id: 'commentWar' });
  });

  it('rule 5: uses support on rounds 1-4 when prior ability count is even, targeting max HP enemy', () => {
    const s = newGame('P', 'wizard');
    s.player.talents.push('circularRef', 'doxxing');
    s.player.cur = { ...maxStats(s.player) };
    const b = startBattle(s, [{ id: 'pigeon', level: 1 }, { id: 'salesman', level: 10 }]);
    toInput(b, s);
    b.round = 1;
    const maxEnemy = b.enemies.reduce((a, e) => (e.hp > a.hp ? e : a), b.enemies[0]);
    expect(chooseAction(b, b.party[0])).toEqual({ type: 'ability', id: 'circularRef', target: maxEnemy.key });
    // Odd count of used abilities skips rule 5
    b.party[0].uses = { circularRef: 1 };
    const oddAction = chooseAction(b, b.party[0]);
    expect(oddAction.type === 'ability' ? oddAction.id : '').not.toBe('doxxing');
  });

  it('rule 6: excludes patience abilities that would block takeTwo, and excludes risky roadRage', () => {
    const s = newGame('P', 'cleric');
    s.player.level = 10;
    s.player.talents.push('sideEffects', 'vlookup');
    s.player.cur = { ...maxStats(s.player) };
    const takeTwoCost = abilityCost(s.player, 'takeTwo').patience;
    s.player.cur.patience = takeTwoCost + 1;
    const b = startBattle(s, [{ id: 'pigeon', level: 10 }]);
    b.round = 5;
    expect(chooseAction(b, b.party[0])).toEqual({ type: 'attack', target: b.enemies[0].key });

    // roadRage excluded when Dignity would drop below 35% and estimated dmg < target HP
    const s2 = newGame('B', 'barbarian');
    s2.player.level = 1;
    const m2 = maxStats(s2.player);
    s2.player.cur = { ...m2, dignity: Math.floor(m2.dignity * 0.36) };
    const b2 = startBattle(s2, [{ id: 'attendant', level: 10 }]);
    expect(chooseAction(b2, b2.party[0])).toEqual({ type: 'attack', target: b2.enemies[0].key });
  });

  it('chooses the exact same actions regardless of talent learning order', () => {
    const tA = ['vlookup', 'perMyLastEmail', 'replyAll', 'pivotTable', 'leftOnRead', 'compliment'];
    const tB = [...tA].reverse();
    const s1 = newGame('A', 'wizard');
    s1.player.level = 12;
    s1.player.talents = tA;
    s1.player.cur = { ...maxStats(s1.player) };
    const s2 = newGame('B', 'wizard');
    s2.player.level = 12;
    s2.player.talents = tB;
    s2.player.cur = { ...maxStats(s2.player) };

    const b1 = startBattle(s1, [{ id: 'pigeon', level: 10 }, { id: 'salesman', level: 10 }]);
    const b2 = startBattle(s2, [{ id: 'pigeon', level: 10 }, { id: 'salesman', level: 10 }]);
    expect(chooseAction(b1, b1.party[0])).toEqual(chooseAction(b2, b2.party[0]));
  });
});
