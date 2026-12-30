import { describe, expect, it } from 'vitest';
import { createCharacter } from '../../src/character';
import { foeLevel, grantRewards, PARTY_SCALE, startBattle } from '../../src/combat';
import {
  DIFFICULTY_TABLE,
  difficultyAt,
  FOE_LEVEL_BONUS_3,
  FOE_LEVEL_BONUS_4,
  FOE_LEVEL_MIN_PLAYER,
} from '../../src/data/difficulty';
import { ENEMIES, enemyScale } from '../../src/data/enemies';
import { income } from '../../src/data/economy';
import { newGame } from '../../src/state';
import { setRng } from '../../src/util';

describe('DES-18 difficulty table and foeLevel', () => {
  it('matches the two tables in DES-18', () => {
    expect(DIFFICULTY_TABLE).toEqual([
      { level: 1, hp: 1.6, power: 3.05, zoneHp: 1, zonePower: 2.4, coins: 1.1 },
      { level: 3, hp: 1.7, power: 2.75, zoneHp: 1, zonePower: 2.2, coins: 1.3 },
      { level: 5, hp: 1.6, power: 2.3, zoneHp: 0.9, zonePower: 1.9, coins: 1 },
      { level: 12, hp: 1.7, power: 2.8, zoneHp: 0.9, zonePower: 2.2, coins: 1 },
      { level: 20, hp: 1.7, power: 2.75, zoneHp: 0.9, zonePower: 2.2, coins: 1 },
      { level: 33, hp: 2, power: 3.15, zoneHp: 1, zonePower: 3.05, coins: 1 },
    ]);
    expect(FOE_LEVEL_MIN_PLAYER).toBe(5);
    expect(FOE_LEVEL_BONUS_3).toBe(1);
    expect(FOE_LEVEL_BONUS_4).toBe(2);
  });

  it('interpolates intermediate levels linearly', () => {
    const mid = difficultyAt(2, 1);
    expect(mid.hp).toBeCloseTo(1.65, 6);
    expect(mid.power).toBeCloseTo(2.9, 6);
    expect(mid.zoneHp).toBeCloseTo(1, 6);
    expect(mid.zonePower).toBeCloseTo(2.3, 6);
    expect(mid.coins).toBeCloseTo(1.2, 6);

    const mid2 = difficultyAt(4, 1);
    expect(mid2.hp).toBeCloseTo(1.65, 6);
    expect(mid2.power).toBeCloseTo(2.525, 6);
    expect(mid2.zoneHp).toBeCloseTo(0.95, 6);
    expect(mid2.zonePower).toBeCloseTo(2.05, 6);
    expect(mid2.coins).toBeCloseTo(1.15, 6);
  });

  it('level 1 solo sets hp, power, zoneHp, zonePower to 1', () => {
    expect(difficultyAt(1, 0)).toEqual({ hp: 1, power: 1, zoneHp: 1, zonePower: 1, coins: 1.1 });
    expect(difficultyAt(1, 1)).toEqual({ hp: 1.6, power: 3.05, zoneHp: 1, zonePower: 2.4, coins: 1.1 });
  });

  it('foeLevel scales for 1-4 members (KO included) at player levels 4 and 5, with no cap', () => {
    const s = newGame('Hero', 'warrior');
    s.player.level = 4;
    expect(foeLevel(s, 4)).toBe(4);
    s.companions.push(createCharacter('A', 'cleric', 4));
    expect(foeLevel(s, 4)).toBe(4);
    s.companions.push(createCharacter('B', 'rogue', 4));
    expect(foeLevel(s, 4)).toBe(4);
    s.companions.push(createCharacter('C', 'bard', 4));
    expect(foeLevel(s, 4)).toBe(4);

    s.player.level = 5;
    s.companions[0].cur.dignity = 0; // KO still counts
    expect(foeLevel(s, 5)).toBe(7); // 4 members -> +2
    expect(foeLevel(s, 33)).toBe(35); // no cap above 33

    s.companions.pop();
    expect(foeLevel(s, 5)).toBe(6); // 3 members -> +1

    s.companions.pop();
    expect(foeLevel(s, 5)).toBe(5); // 2 members -> +0

    s.companions.pop();
    expect(foeLevel(s, 5)).toBe(5); // 1 member -> +0
  });

  it('startBattle uses player level row, applies foeLevel once, and leaves Spawn.enemies untouched', () => {
    const s = newGame('Hero', 'warrior');
    s.player.level = 5;
    s.companions.push(createCharacter('A', 'cleric', 5), createCharacter('B', 'rogue', 5));
    const specs = [{ id: 'salesman', level: 2 }];
    const b = startBattle(s, specs);
    const e = b.enemies[0];
    expect(specs[0].level).toBe(2);
    expect(e.level).toBe(3); // 2 + 1 (3 members at player Lv5)
    const diff = difficultyAt(5, 2); // player level 5 row, NOT enemy level 2/3
    expect(e.maxHp).toBe(Math.round(ENEMIES.salesman.hp * enemyScale(3, 'hp') * (1 + PARTY_SCALE.hp * 2) * diff.hp));
    expect(e.powerMult).toBeCloseTo((1 + PARTY_SCALE.power * 2) * diff.power, 6);

    const zb = startBattle(s, specs, { hostile: true });
    const ze = zb.enemies[0];
    expect(ze.level).toBe(3);
    expect(ze.maxHp).toBe(Math.round(ENEMIES.salesman.hp * enemyScale(3, 'hp') * (1 + PARTY_SCALE.hp * 2) * diff.zoneHp));
    expect(ze.powerMult).toBeCloseTo((1 + PARTY_SCALE.power * 2) * diff.zonePower, 6);
  });

  it('grantRewards applies the DES-18 coins column once using the player level row', () => {
    const prevRng = Math.random;
    // Fixed rng returning 0.5 -> randInt(5, 15) = Math.floor(0.5 * 11) + 5 = 10
    setRng(() => 0.5);
    Math.random = () => 0.5;
    try {
      const s = newGame('Hero', 'warrior');
      s.player.level = 3; // DES-18 coins=1.3 (vs enemy level 1 coins=1.1)
      s.companions.push(createCharacter('A', 'cleric', 3));
      const coinsBefore = s.coins;
      const b = startBattle(s, [{ id: 'pigeon', level: 1 }]);
      const rewards = grantRewards(b, s);
      // raw = income(randInt(5,15) * e.level * 1) = income(10); applied ONCE with diff(3).coins = 1.3
      // (If omitted: income(10); if applied twice: Math.round(Math.round(income(10)*1.3)*1.3); if enemy level 1: 1.1)
      const raw = income(10);
      expect(rewards.coins).toBe(Math.round(raw * 1.3));
      expect(s.coins - coinsBefore).toBe(rewards.coins);

      // Hostile fight: 1.5x before coins multiplier
      const s2 = newGame('Hero', 'warrior');
      s2.player.level = 3;
      s2.companions.push(createCharacter('A', 'cleric', 3));
      const b2 = startBattle(s2, [{ id: 'pigeon', level: 1 }], { hostile: true });
      const r2 = grantRewards(b2, s2);
      expect(r2.coins).toBe(Math.round(Math.round(raw * 1.5) * 1.3));
    } finally {
      Math.random = prevRng;
      setRng(prevRng);
    }
  });
});
