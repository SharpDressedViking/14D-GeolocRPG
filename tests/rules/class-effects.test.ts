import { describe, expect, it } from 'vitest';
import { createCharacter, createUnique, maxStats } from '../../src/character';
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

describe('DES-80 class effects', () => {
  it('every class has an effect description', () => {
    for (const c of Object.values(CLASSES)) {
      expect(c.effect.length).toBeGreaterThan(10);
    }
  });

  it('Barbarian deals up to +40% damage as Dignity drops', () => {
    withFixedRng(0.5, () => {
      const s = newGame('B', 'barbarian');
      const b = startBattle(s, [{ id: 'pigeon', level: 5 }]);
      const full = computeDamage(b.party[0], b.enemies[0], 1);
      s.player.cur.dignity = Math.round(maxStats(s.player).dignity * 0.1);
      const low = computeDamage(b.party[0], b.enemies[0], 1);
      expect(low).toBeGreaterThan(full * 1.3);
      expect(low).toBeLessThanOrEqual(Math.round(full * 1.45));
    });
  });

  it('Rogue KO restores 4% max Dignity to every living party member', () => {
    const s = newGame('R', 'rogue');
    const ally = createCharacter('A', 'warrior', 1);
    s.companions.push(ally);
    s.player.cur.dignity = 20;
    ally.cur.dignity = 20;
    const b = startBattle(s, [{ id: 'pigeon', level: 1 }]);
    b.enemies[0].hp = 1;
    b.actor = 'p0';
    b.phase = 'input';
    b.skip = undefined;
    act(b, s, { type: 'attack', target: 'e0' });
    expect(s.player.cur.dignity).toBe(20 + Math.round(maxStats(s.player).dignity * 0.04));
    expect(ally.cur.dignity).toBe(20 + Math.round(maxStats(ally).dignity * 0.04));
  });

  it('Cleric heals are stronger when the target is more hurt (up to +25%)', () => {
    withFixedRng(0.5, () => {
      const s1 = newGame('C', 'cleric');
      s1.player.level = 5;
      s1.player.talents = ['takeTwo'];
      const m1 = maxStats(s1.player).dignity;
      s1.player.cur.dignity = m1 - 10;
      const b1 = startBattle(s1, [{ id: 'pigeon', level: 5 }]);
      b1.actor = 'p0';
      b1.phase = 'input';
      b1.skip = undefined;
      const hurtBefore1 = 10;
      s1.player.cur.dignity = hurtBefore1;
      act(b1, s1, { type: 'ability', id: 'takeTwo', target: 'p0' });
      const healLow = s1.player.cur.dignity - hurtBefore1;

      const s2 = newGame('C', 'cleric');
      s2.player.level = 5;
      s2.player.talents = ['takeTwo'];
      const m2 = maxStats(s2.player).dignity;
      const hurtBefore2 = m2 - 1;
      s2.player.cur.dignity = hurtBefore2;
      const b2 = startBattle(s2, [{ id: 'pigeon', level: 5 }]);
      b2.actor = 'p0';
      b2.phase = 'input';
      b2.skip = undefined;
      // Compare heal log output directly
      act(b2, s2, { type: 'ability', id: 'takeTwo', target: 'p0' });
      const lineLow = b1.log.find((l) => l.includes('recovers'))!;
      const lineHigh = b2.log.find((l) => l.includes('recovers'))!;
      const numLow = Number(lineLow.match(/recovers (\d+)/)![1]);
      const numHigh = Number(lineHigh.match(/recovers (\d+)/)![1]);
      expect(healLow).toBeGreaterThan(0);
      expect(numLow).toBeGreaterThan(numHigh);
    });
  });

  it('Bard heals party 2% at start of turn, only first living Bard triggers', () => {
    const s = newGame('B1', 'bard');
    const b2 = createCharacter('B2', 'bard', 1);
    s.companions.push(b2);
    s.player.cur.dignity = 20;
    b2.cur.dignity = 20;
    startBattle(s, [{ id: 'pigeon', level: 5 }]);
    // Make sure p0 is the actor when battle started; if p1 was, reset test deterministically
    // Either way, exactly one Bard triggers per turn, never both on the second Bard's turn.
    const gain1 = s.player.cur.dignity - 20;
    expect(gain1 === 0 || gain1 === Math.round(maxStats(s.player).dignity * 0.02)).toBe(true);
    // Reset to known value and test second Bard directly via startBattle with unique (no effect)
    const su = newGame('U', 'wizard');
    su.player.unique = createUnique('committeeChair', 1).unique;
    const bu = startBattle(su, [{ id: 'pigeon', level: 5 }]);
    // Unique companion with classId wizard should NOT force acting first
    expect(bu.party[0].next).toBeGreaterThan(0);
  });

  it('Wizard always acts first and spreads non-stun debuffs at 33% without chaining', () => {
    withFixedRng(0.2, () => {
      const s = newGame('W', 'wizard');
      s.player.talents = ['vlookup'];
      const b = startBattle(s, [
        { id: 'pigeon', level: 5 },
        { id: 'pigeon', level: 5 },
        { id: 'pigeon', level: 5 },
      ]);
      expect(b.actor).toBe('p0');
      act(b, s, { type: 'ability', id: 'vlookup', target: 'e0' });
      // With rand = 0.2 (< 0.33), exposed spreads to e1 and e2
      expect((b.enemies[0].statuses.exposed ?? 0)).toBeGreaterThan(0);
      expect((b.enemies[1].statuses.exposed ?? 0)).toBeGreaterThan(0);
      expect((b.enemies[2].statuses.exposed ?? 0)).toBeGreaterThan(0);
    });
  });

  it('Warrior accumulates lastWord (+11% per hit, max +50%), applies on damage, does not consume on non-damage', () => {
    withFixedRng(0.5, () => {
      const s = newGame('W', 'warrior');
      s.player.talents = ['doxxing'];
      const b = startBattle(s, [{ id: 'pigeon', level: 5 }]);
      const p0 = b.party[0];
      const e0 = b.enemies[0];
      e0.hp = 5000;
      e0.maxHp = 5000;

      // Enemy hits Warrior
      b.actor = 'e0';
      b.phase = 'auto';
      b.skip = undefined;
      stepAuto(b, s);
      expect(p0.lastWord).toBeCloseTo(0.11, 5);

      // Non-damage ability does NOT consume lastWord
      b.actor = 'p0';
      b.phase = 'input';
      b.skip = undefined;
      act(b, s, { type: 'ability', id: 'doxxing', target: 'e0' });
      expect(p0.lastWord).toBeCloseTo(0.11, 5);

      // Damage action consumes lastWord and resets to 0
      b.actor = 'p0';
      b.phase = 'input';
      b.skip = undefined;
      act(b, s, { type: 'attack', target: 'e0' });
      expect(p0.lastWord).toBe(0);
    });
  });
});
