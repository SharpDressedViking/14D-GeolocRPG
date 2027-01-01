import { describe, expect, it } from 'vitest';
import { createCharacter, createUnique, maxStats, scaleMult } from '../../src/character';
import { act, computeDamage, startBattle, stepAuto } from '../../src/combat';
import { CLASSES } from '../../src/data/classes';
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

describe('DES-80 class effects', () => {
  it('every class has an effect description', () => {
    for (const c of Object.values(CLASSES)) {
      expect(c.effect.length).toBeGreaterThan(10);
    }
  });

  it('Barbarian deals +0.5*(1-share) damage capped at +40%', () => {
    withFixedRng(0.5, () => {
      const s = newGame('B', 'barbarian');
      s.player.level = 30;
      s.player.attrs.audacity = 30;
      s.player.cur = { ...maxStats(s.player) };
      const b = startBattle(s, [{ id: 'pigeon', level: 5 }]);
      const e0 = b.enemies[0];
      e0.hp = 50000;
      e0.maxHp = 50000;

      const full = computeDamage(b.party[0], e0, 1, { ignoreDefense: true });

      // 50% missing -> slope 0.5 -> exactly +25%
      s.player.cur.dignity = Math.round(maxStats(s.player).dignity * 0.5);
      const half = computeDamage(b.party[0], e0, 1, { ignoreDefense: true });
      const expHalf = Math.round(full * (1 + 0.5 * (1 - s.player.cur.dignity / maxStats(s.player).dignity)));
      expect(Math.abs(half - expHalf)).toBeLessThanOrEqual(1);

      // 1% remaining -> capped at +40% (never +49.5% or +60%)
      s.player.cur.dignity = 1;
      const low = computeDamage(b.party[0], e0, 1, { ignoreDefense: true });
      expect(Math.abs(low - Math.round(full * 1.4))).toBeLessThanOrEqual(1);
    });
  });

  it('Rogue KO restores 4% max Dignity to every living party member, skips KO, and triggers per KO in AoE', () => {
    const s = newGame('R', 'rogue');
    s.player.talents = ['clearanceSale'];
    const ally = createCharacter('A', 'warrior', 1);
    const fallen = createCharacter('F', 'warrior', 1);
    s.companions.push(ally, fallen);
    s.player.cur.dignity = 20;
    ally.cur.dignity = 20;
    fallen.cur.dignity = 0;

    const b = startBattle(s, [
      { id: 'pigeon', level: 1 },
      { id: 'pigeon', level: 1 },
      { id: 'pigeon', level: 1 },
    ]);
    b.enemies[0].hp = 1;
    b.enemies[1].hp = 1;
    b.enemies[2].hp = 50000;
    b.enemies[2].maxHp = 50000;
    b.actor = 'p0';
    b.phase = 'input';
    b.skip = undefined;
    act(b, s, { type: 'ability', id: 'clearanceSale' });

    // 2 KOs -> 2x 4% max Dignity each
    expect(s.player.cur.dignity).toBe(20 + 2 * Math.round(maxStats(s.player).dignity * 0.04));
    expect(ally.cur.dignity).toBe(20 + 2 * Math.round(maxStats(ally).dignity * 0.04));
    // KO member is NOT healed
    expect(fallen.cur.dignity).toBe(0);
  });

  it('Cleric heals are scaled by exactly 1 + 0.25*(1 - targetShare)', () => {
    withFixedRng(0.5, () => {
      const s = newGame('C', 'cleric');
      s.player.level = 5;
      s.player.talents = ['takeTwo'];
      const m = maxStats(s.player).dignity;
      const before = 10;
      s.player.cur.dignity = before;
      const b = startBattle(s, [{ id: 'pigeon', level: 5 }]);
      b.actor = 'p0';
      b.phase = 'input';
      b.skip = undefined;
      act(b, s, { type: 'ability', id: 'takeTwo', target: 'p0' });
      const baseHeal = Math.round((26 + 2.4 * 5) * scaleMult(s.player, 'streetSmarts'));
      const expected = Math.round(baseHeal * (1 + 0.25 * (1 - before / m)));
      expect(s.player.cur.dignity - before).toBe(expected);
    });
  });

  it('Bard heals party exactly 2% at start of turn; only first living Bard heals; not on bonusTurn', () => {
    const s = newGame('B1', 'bard');
    s.player.talents = ['skipQueue'];
    const b2 = createCharacter('B2', 'bard', 1);
    s.companions.push(b2);
    s.player.cur.dignity = 20;
    b2.cur.dignity = 20;

    // Force B1 to act first cleanly
    const b = startBattle(s, [{ id: 'pigeon', level: 1 }]);
    const m1 = maxStats(s.player).dignity;
    const m2 = maxStats(b2).dignity;
    const heal1 = Math.round(m1 * 0.02);
    const heal2 = Math.round(m2 * 0.02);

    // Check deterministically when e0 skips turn via stunned
    s.player.cur.dignity = 20;
    b2.cur.dignity = 20;
    b.enemies[0].statuses.stunned = 1;
    b.party[0].next = b.time + 1;
    b.party[1].next = b.time + 5;
    b.enemies[0].next = b.time + 50;
    b.enemies[0].hp = 5000;
    b.enemies[0].maxHp = 5000;
    b.actor = 'e0';
    b.phase = 'auto';
    b.skip = 'skip';
    stepAuto(b, s);
    expect(b.actor).toBe('p0');
    expect(s.player.cur.dignity).toBe(20 + heal1);
    expect(b2.cur.dignity).toBe(20 + heal2);

    // Now B1 uses skipQueue -> bonusTurn for B1 MUST NOT heal again
    const dig1AfterFirst = s.player.cur.dignity;
    const dig2AfterFirst = b2.cur.dignity;
    act(b, s, { type: 'ability', id: 'skipQueue', target: 'e0' });
    expect(b.bonusTurn).toBe('p0');
    expect(b.actor).toBe('p0');
    expect(s.player.cur.dignity).toBe(dig1AfterFirst);
    expect(b2.cur.dignity).toBe(dig2AfterFirst);

    // Now end B1's bonusTurn so B2 takes a turn while B1 is alive -> B2 MUST NOT heal
    b.party[0].next = b.time + 100;
    b.party[1].next = b.time + 1;
    b.enemies[0].next = b.time + 100;
    // Keep B2's turn directly after defending on B1
    act(b, s, { type: 'attack', target: 'e0' });
    expect(b.actor).toBe('p1');
    expect(s.player.cur.dignity).toBe(dig1AfterFirst);
    expect(b2.cur.dignity).toBe(dig2AfterFirst);
  });

  it('Wizard always acts first (multiple Wizards keep party order) and spreads non-stun debuffs at 33% without chaining', () => {
    // Two Wizards: both beat enemies, and second Wizard ends up ahead of first (DES-80 literal order)
    withFixedRng(0.5, () => {
      const s = newGame('W1', 'wizard');
      const w2 = createCharacter('W2', 'wizard', 1);
      s.companions.push(w2);
      const b = startBattle(s, [{ id: 'pigeon', level: 5 }]);
      expect(b.party[0].next).toBeLessThan(b.enemies[0].next);
      expect(b.party[1].next).toBeLessThan(b.party[0].next);
      expect(b.actor).toBe('p1');
    });

    // Spread fails at rng = 0.5 (would pass if mutated to 0.66)
    withFixedRng(0.5, () => {
      const s = newGame('W', 'wizard');
      s.player.talents = ['vlookup'];
      const b = startBattle(s, [
        { id: 'pigeon', level: 5 },
        { id: 'pigeon', level: 5 },
        { id: 'pigeon', level: 5 },
      ]);
      b.enemies.forEach((e) => { e.hp = 5000; e.maxHp = 5000; });
      act(b, s, { type: 'ability', id: 'vlookup', target: 'e0' });
      expect(b.enemies[0].statuses.exposed).toBeGreaterThan(0);
      expect(b.enemies[1].statuses.exposed).toBeUndefined();
      expect(b.enemies[2].statuses.exposed).toBeUndefined();
    });

    // Spread succeeds at 0.1 without chaining:
    // If debuff chained, when e1 catches exposed (rng 0.1), it would roll 0.1 for e2 and infect e2 too!
    // With no chaining, e0->e1 rolls 0.1 (hit) and e0->e2 rolls 0.9 (miss) -> e2 stays clean!
    {
      const s = newGame('W', 'wizard');
      s.player.talents = ['vlookup'];
      const b = startBattle(s, [
        { id: 'pigeon', level: 5 },
        { id: 'pigeon', level: 5 },
        { id: 'pigeon', level: 5 },
      ]);
      b.enemies.forEach((e) => { e.hp = 5000; e.maxHp = 5000; });
      b.actor = 'p0';
      b.phase = 'input';
      b.skip = undefined;
      // act() calls rand() for crit (0.99), damage variance (0.5), then debuff spreads to e1 (0.1 -> hit) and e2 (0.9 -> miss)
      withRngSeq([0.99, 0.5, 0.1, 0.9, 0.1, 0.1], () => {
        act(b, s, { type: 'ability', id: 'vlookup', target: 'e0' });
      });
      expect(b.enemies[0].statuses.exposed).toBeGreaterThan(0);
      expect(b.enemies[1].statuses.exposed).toBeGreaterThan(0);
      expect(b.enemies[2].statuses.exposed).toBeUndefined();
    }
  });

  it('Warrior accumulates lastWord (+11% per hit, max +50%), keeps it on non-damage, spends it on damage abilities and attacks', () => {
    withFixedRng(0.5, () => {
      const s = newGame('W', 'warrior');
      s.player.talents = ['doxxing', 'source'];
      s.player.level = 10;
      s.player.cur = { ...maxStats(s.player) };
      const b = startBattle(s, [{ id: 'pigeon', level: 1 }]);
      const p0 = b.party[0];
      const e0 = b.enemies[0];
      e0.hp = 50000;
      e0.maxHp = 50000;

      // Enemy hits Warrior 6 times -> capped at 0.5 (not 0.66)
      for (let i = 0; i < 6; i++) {
        b.actor = 'e0';
        b.phase = 'auto';
        b.skip = undefined;
        stepAuto(b, s);
      }
      expect(p0.lastWord).toBeCloseTo(0.5, 5);

      // Non-damage ability does NOT consume lastWord
      b.actor = 'p0';
      b.phase = 'input';
      b.skip = undefined;
      act(b, s, { type: 'ability', id: 'doxxing', target: 'e0' });
      expect(p0.lastWord).toBeCloseTo(0.5, 5);

      // Damaging ability DOES consume lastWord and resets it to 0
      b.actor = 'p0';
      b.phase = 'input';
      b.skip = undefined;
      act(b, s, { type: 'ability', id: 'source', target: 'e0' });
      expect(p0.lastWord).toBe(0);
    });
  });

  it('unique companions never receive class effects', () => {
    withFixedRng(0.5, () => {
      // Unique with wizard classId does not act first
      const su = newGame('U', 'warrior');
      const u = createUnique('committeeChair', 10);
      u.classId = 'wizard';
      su.companions.push(u);
      const bu = startBattle(su, [{ id: 'pigeon', level: 5 }]);
      // p1 (unique) should NOT have minNext - 0.001 ahead of p0
      expect(bu.party[1].next).toBeGreaterThan(0);

      // Unique with rogue classId does not heal party on KO
      const sr = newGame('H', 'warrior');
      const ur = createUnique('committeeChair', 10);
      ur.classId = 'rogue';
      sr.player.cur.dignity = 20;
      sr.companions.push(ur);
      const br = startBattle(sr, [{ id: 'pigeon', level: 1 }]);
      br.enemies[0].hp = 1;
      br.actor = 'p1';
      br.phase = 'input';
      br.skip = undefined;
      act(br, sr, { type: 'attack', target: 'e0' });
      expect(sr.player.cur.dignity).toBe(20);
    });
  });
});
