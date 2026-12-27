import { describe, expect, it } from 'vitest';
import { createUnique, maxStats } from '../../src/character';
import { act, computeDamage, hasQuorum, startBattle } from '../../src/combat';
import { UNIQUES } from '../../src/data/uniques';
import { ITEMS } from '../../src/data/items';
import { makeGear } from '../../src/gear';
import { newGame } from '../../src/state';
import { setRng } from '../../src/util';

function withFixedRng<T>(v: number, fn: () => T): T {
  setRng(() => v);
  try {
    return fn();
  } finally {
    setRng(Math.random);
  }
}

describe('DES-83 Committee Chair and chairBell', () => {
  it('defines Quorum effect, secondCall (18), adjourned (26), and updated chairBell', () => {
    const u = UNIQUES.committeeChair;
    expect(u.effect).toContain('Quorum');
    expect(u.abilities.find((a) => a.id === 'secondCall')?.level).toBe(18);
    expect(u.abilities.find((a) => a.id === 'adjourned')?.level).toBe(26);
    expect(ITEMS.chairBell.scaling).toEqual({ smallTalk: 'S', bureaucratese: 'A' });
  });

  it('Quorum gives -10% damage taken only while every party member is standing', () => {
    withFixedRng(0.5, () => {
      const s = newGame('H', 'warrior');
      const chair = createUnique('committeeChair', 10);
      s.companions.push(chair);
      const b = startBattle(s, [{ id: 'pigeon', level: 10 }]);
      expect(hasQuorum(b)).toBe(true);
      const withQ = computeDamage(b.enemies[0], b.party[0], 1, { quorum: true });
      const withoutQ = computeDamage(b.enemies[0], b.party[0], 1, { quorum: false });
      expect(withQ).toBeLessThan(withoutQ);

      chair.cur.dignity = 0;
      expect(hasQuorum(b)).toBe(false);
    });
  });

  it('secondCall throws and spends nothing when no one is KO or already used', () => {
    const s = newGame('H', 'warrior');
    const chair = createUnique('committeeChair', 18);
    s.companions.push(chair);
    const b = startBattle(s, [{ id: 'pigeon', level: 10 }]);
    b.actor = 'p1';
    b.phase = 'input';
    b.skip = undefined;
    const patBefore = chair.cur.patience;
    expect(() => act(b, s, { type: 'ability', id: 'secondCall' })).toThrow(/No knocked-out/);
    expect(chair.cur.patience).toBe(patBefore);

    // KO hero -> revives at 30%
    s.player.cur.dignity = 0;
    b.actor = 'p1';
    b.phase = 'input';
    b.skip = undefined;
    act(b, s, { type: 'ability', id: 'secondCall' });
    expect(s.player.cur.dignity).toBe(Math.round(maxStats(s.player).dignity * 0.3));
    expect(b.party[0].statuses).toEqual({});

    // Second use throws and costs nothing
    s.player.cur.dignity = 0;
    const patAfter = chair.cur.patience;
    b.actor = 'p1';
    b.phase = 'input';
    b.skip = undefined;
    expect(() => act(b, s, { type: 'ability', id: 'secondCall' })).toThrow(/Already used/);
    expect(chair.cur.patience).toBe(patAfter);
  });

  it('adjourned stuns enemies once per fight (90% normal, 70% boss) ignoring socialBonus', () => {
    withFixedRng(0.8, () => {
      const s = newGame('H', 'warrior');
      const chair = createUnique('committeeChair', 26);
      chair.attrs.smallTalk = 30;
      s.companions.push(chair);
      const b = startBattle(s, [
        { id: 'pigeon', level: 20 },
        { id: 'committeeChair', level: 20 },
      ]);
      // Delay enemies so beginTurn does not immediately consume the stun on endTurn
      b.enemies[0].next = 9999;
      b.enemies[1].next = 9999;
      b.actor = 'p1';
      b.phase = 'input';
      b.skip = undefined;
      act(b, s, { type: 'ability', id: 'adjourned' });
      expect(b.enemies[0].statuses.stunned).toBe(1);
      expect(b.enemies[1].statuses.stunned).toBeUndefined();
      const cafAfter = chair.cur.caffeine;
      b.actor = 'p1';
      b.phase = 'input';
      b.skip = undefined;
      expect(() => act(b, s, { type: 'ability', id: 'adjourned' })).toThrow(/Already used/);
      expect(chair.cur.caffeine).toBe(cafAfter);
    });
  });

  it('chairBell never stuns boss or zoneBoss at battle start and rolls once even with two bells', () => {
    withFixedRng(0.0, () => {
      const s = newGame('H', 'warrior');
      s.player.weapon = makeGear('chairBell');
      const c2 = createUnique('committeeChair', 5);
      c2.weapon = makeGear('chairBell');
      s.companions.push(c2);

      const bBoss = startBattle(s, [{ id: 'committeeChair', level: 10 }]);
      expect(bBoss.enemies[0].statuses.stunned).toBeUndefined();

      const bNorm = startBattle(s, [
        { id: 'pigeon', level: 5 },
        { id: 'pigeon', level: 5 },
      ]);
      // Count via the start-of-battle bell log line (robust even if the stunned enemy acts first and consumes its 1-turn stun in beginTurn)
      const bellLines = bNorm.log.filter((l) => l.includes('called to order before the fight begins.'));
      expect(bellLines).toHaveLength(1);
    });
  });
});
