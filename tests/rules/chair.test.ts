import { describe, expect, it } from 'vitest';
import { createUnique, maxStats, scaleMult } from '../../src/character';
import { STAT_PIVOT } from '../../src/data/stats';
import { actionDelay, act, computeDamage, hasQuorum, startBattle } from '../../src/combat';
import { UNIQUES } from '../../src/data/uniques';
import { ENEMIES } from '../../src/data/enemies';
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

function withRngSeq<T>(seq: number[], fn: () => T): T {
  let i = 0;
  setRng(() => {
    const v = seq[Math.min(i, seq.length - 1)];
    i++;
    return v;
  });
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

  it('Quorum gives exactly -10% damage taken only while every party member is standing', () => {
    withFixedRng(0.5, () => {
      const s = newGame('H', 'warrior');
      const chair = createUnique('committeeChair', 10);
      s.companions.push(chair);
      const b = startBattle(s, [{ id: 'pigeon', level: 30 }]);
      expect(hasQuorum(b)).toBe(true);
      const withQ = computeDamage(b.enemies[0], b.party[0], 1, { quorum: true });
      const withoutQ = computeDamage(b.enemies[0], b.party[0], 1, { quorum: false });
      expect(withQ).toBe(Math.max(1, Math.round(withoutQ * 0.9)));

      chair.cur.dignity = 0;
      expect(hasQuorum(b)).toBe(false);
    });
  });

  it('pointOfOrder (1.2x, 60% stun), motionCarried (max(1, 4.5*lvl-4) + toasted), readMinutes (1.6x AoE, 30% exhaust)', () => {
    // pointOfOrder: 1.2x damage + 60% stun
    {
      const s = newGame('H', 'warrior');
      const chair = createUnique('committeeChair', 10);
      chair.attrs.smallTalk = STAT_PIVOT; // socialBonus = 0
      chair.cur = { ...maxStats(chair) };
      s.companions.push(chair);
      const b = startBattle(s, [{ id: 'pigeon', level: 5 }]);
      b.enemies[0].hp = 50000;
      b.enemies[0].maxHp = 50000;
      b.enemies[0].next = 9999;

      // Fail stun at rng = 0.75 (would pass if mutated to 0.95!)
      withFixedRng(0.75, () => {
        b.actor = 'p1';
        b.phase = 'input';
        b.skip = undefined;
        const exp = computeDamage(b.party[1], b.enemies[0], 1.2, { scale: 'bureaucratese', type: 'mental' });
        act(b, s, { type: 'ability', id: 'pointOfOrder', target: 'e0' });
        expect(50000 - b.enemies[0].hp).toBe(exp);
        expect(b.enemies[0].statuses.stunned).toBeUndefined();
      });

      // Hit stun at rng = 0.55
      withFixedRng(0.55, () => {
        b.actor = 'p1';
        b.phase = 'input';
        b.skip = undefined;
        act(b, s, { type: 'ability', id: 'pointOfOrder', target: 'e0' });
        expect(b.enemies[0].statuses.stunned).toBe(1);
      });
    }

    // motionCarried: heal max(1, 4.5*lvl - 4) * streetSmarts
    withFixedRng(0.5, () => {
      const s = newGame('H', 'warrior');
      const chair = createUnique('committeeChair', 10);
      chair.cur = { ...maxStats(chair) };
      s.companions.push(chair);
      s.player.cur.dignity = 10;
      const b = startBattle(s, [{ id: 'pigeon', level: 5 }]);
      b.actor = 'p1';
      b.phase = 'input';
      b.skip = undefined;
      act(b, s, { type: 'ability', id: 'motionCarried' });
      expect(s.player.cur.dignity - 10).toBe(Math.round(Math.max(1, 4.5 * 10 - 4) * scaleMult(chair, 'streetSmarts')));
      expect(b.party[0].statuses.toasted).toBe(3);
    });

    // readMinutes: 1.6x AoE + 30% exhaust
    {
      const s = newGame('H', 'warrior');
      const chair = createUnique('committeeChair', 10);
      chair.attrs.smallTalk = STAT_PIVOT; // socialBonus = 0
      chair.cur = { ...maxStats(chair) };
      s.companions.push(chair);
      const b = startBattle(s, [
        { id: 'pigeon', level: 5 },
        { id: 'pigeon', level: 5 },
      ]);
      b.enemies.forEach((e) => { e.hp = 50000; e.maxHp = 50000; });

      // Fail exhaust at rng = 0.5 (would pass if mutated to 0.8!)
      withFixedRng(0.5, () => {
        b.actor = 'p1';
        b.phase = 'input';
        b.skip = undefined;
        const exp = computeDamage(b.party[1], b.enemies[0], 1.6, { scale: 'bureaucratese', type: 'mental' });
        act(b, s, { type: 'ability', id: 'readMinutes' });
        expect(50000 - b.enemies[0].hp).toBe(exp);
        expect(50000 - b.enemies[1].hp).toBe(exp);
        expect(b.enemies[0].statuses.exhaustion).toBeUndefined();
      });
    }
  });

  it('secondCall throws and spends nothing when no one is KO or already used; revived member gets full actionDelay', () => {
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

    // KO hero -> revives at 30%, no statuses, next = time + actionDelay
    s.player.cur.dignity = 0;
    b.party[0].statuses = { exhausted: 2 } as any;
    b.party[0].next = b.time;
    b.actor = 'p1';
    b.phase = 'input';
    b.skip = undefined;
    const tBefore = b.time;
    act(b, s, { type: 'ability', id: 'secondCall' });
    expect(s.player.cur.dignity).toBe(Math.round(maxStats(s.player).dignity * 0.3));
    expect(b.party[0].statuses).toEqual({});
    expect(b.party[0].next).toBe(tBefore + actionDelay(b.party[0]));

    // Second use throws and costs nothing
    s.player.cur.dignity = 0;
    const patAfter = chair.cur.patience;
    b.actor = 'p1';
    b.phase = 'input';
    b.skip = undefined;
    expect(() => act(b, s, { type: 'ability', id: 'secondCall' })).toThrow(/Already used/);
    expect(chair.cur.patience).toBe(patAfter);

    // Fresh wave resets uses so secondCall works again
    const bWave2 = startBattle(s, [{ id: 'pigeon', level: 10 }], { zone: { id: 'z1', wave: 1, waves: 3 } });
    s.player.cur.dignity = 0;
    bWave2.actor = 'p1';
    bWave2.phase = 'input';
    bWave2.skip = undefined;
    expect(() => act(bWave2, s, { type: 'ability', id: 'secondCall' })).not.toThrow();
    expect(s.player.cur.dignity).toBe(Math.round(maxStats(s.player).dignity * 0.3));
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

  it('chairBell never stuns boss or zoneBoss, uses 30% chance, and rolls once even with two bells', () => {
    const s = newGame('H', 'warrior');
    s.player.weapon = makeGear('chairBell');
    const c2 = createUnique('committeeChair', 5);
    c2.weapon = makeGear('chairBell');
    s.companions.push(c2);

    // Boss never stunned (check log line so acting first cannot hide a stun)
    withFixedRng(0.0, () => {
      const bBoss = startBattle(s, [{ id: 'committeeChair', level: 10 }]);
      expect(bBoss.log.filter((l) => l.includes('called to order before the fight begins.'))).toHaveLength(0);
    });

    // Zone boss never stunned (test !d.zoneBoss independently of !d.boss)
    withFixedRng(0.0, () => {
      const savedBoss = ENEMIES.pigeonDon.boss;
      ENEMIES.pigeonDon.boss = false;
      try {
        const bZone = startBattle(s, [{ id: 'pigeonDon', level: 10 }]);
        expect(bZone.log.filter((l) => l.includes('called to order before the fight begins.'))).toHaveLength(0);
      } finally {
        ENEMIES.pigeonDon.boss = savedBoss;
      }
    });

    // Chance is 30%, NOT 60%: rng = 0.45 fails
    withFixedRng(0.45, () => {
      const bNorm = startBattle(s, [{ id: 'pigeon', level: 5 }]);
      expect(bNorm.log.filter((l) => l.includes('called to order before the fight begins.'))).toHaveLength(0);
    });

    // Two bells, ONE roll: init delays (0.5 each for 2 party + 2 enemies = 4 calls), then bell roll = 0.5 (fail);
    // if a second bell attempted to roll, it would consume 0.0 and stun an enemy!
    withRngSeq([0.5, 0.5, 0.5, 0.5, 0.5, 0.0, 0.0], () => {
      const bNorm = startBattle(s, [
        { id: 'pigeon', level: 5 },
        { id: 'pigeon', level: 5 },
      ]);
      expect(bNorm.log.filter((l) => l.includes('called to order before the fight begins.'))).toHaveLength(0);
    });

    // Single successful roll logs once
    withFixedRng(0.0, () => {
      const bNorm = startBattle(s, [
        { id: 'pigeon', level: 5 },
        { id: 'pigeon', level: 5 },
      ]);
      expect(bNorm.log.filter((l) => l.includes('called to order before the fight begins.'))).toHaveLength(1);
    });
  });
});
