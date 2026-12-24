import { describe, expect, it, vi } from 'vitest';
import { createCharacter } from '../../src/character';
import { startBattle, stepAuto } from '../../src/combat';
import { ENEMIES } from '../../src/data/enemies';
import { newGame } from '../../src/state';

describe('DES-82 enemy tactics', () => {
  it('switches single-target no-damage drainPatience move to highest-Patience member ~70% of the time', () => {
    // Use an enemy with a drainPatience-only single-target move if available, or temporarily inspect one
    const key = 'testDrain';
    ENEMIES[key] = {
      id: key,
      name: 'Drain Bot',
      plural: 'Drain Bots',
      icon: '🤖',
      hp: 200,
      power: 1,
      defense: 0,
      speed: 10,
      xp: 10,
      tier: 1,
      line: '...',
      special: { name: 'Sigh', chance: 1, damageMult: 0, drainPatience: 10 },
    };
    try {
      const s = newGame('Low', 'warrior');
      const high = createCharacter('High', 'cleric', 5);
      s.companions.push(high);
      let hitHigh = 0;
      const N = 10000;
      for (let i = 0; i < N; i++) {
        s.player.cur.patience = 20;
        high.cur.patience = 90;
        const b = startBattle(s, [{ id: key, level: 5 }]);
        b.actor = 'e0';
        b.phase = 'auto';
        b.skip = undefined;
        stepAuto(b, s);
        if (high.cur.patience < 90) hitHigh++;
      }
      const ratio = hitHigh / N;
      // Target is picked (~50% high) and then 70% switches to high -> 0.7 + 0.3 * ~0.5 ≈ 0.85
      expect(ratio).toBeGreaterThan(0.7);
      expect(ratio).toBeLessThan(0.95);
    } finally {
      delete ENEMIES[key];
    }
  });

  it('falls back to a basic attack when every usable move has weight 0', () => {
    const key = 'testZero';
    ENEMIES[key] = {
      id: key,
      name: 'Zero Bot',
      plural: 'Zero Bots',
      icon: '🤖',
      hp: 200,
      power: 20,
      defense: 0,
      speed: 10,
      xp: 10,
      tier: 1,
      line: '...',
      special: { name: 'Drain', chance: 1, damageMult: 0, drainPatience: 10 },
    };
    try {
      vi.spyOn(Math, 'random').mockReturnValue(0.5);
      const s = newGame('P', 'warrior');
      s.player.cur.patience = 0;
      const hpBefore = s.player.cur.dignity;
      const b = startBattle(s, [{ id: key, level: 5 }]);
      b.actor = 'e0';
      b.phase = 'auto';
      b.skip = undefined;
      stepAuto(b, s);
      expect(s.player.cur.dignity).toBeLessThan(hpBefore);
      expect(b.log.some((l) => l.includes('attacks'))).toBe(true);
      vi.restoreAllMocks();
    } finally {
      delete ENEMIES[key];
    }
  });
});
