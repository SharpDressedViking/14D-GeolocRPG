import { afterEach, describe, expect, it } from 'vitest';
import { createCharacter, maxStats } from '../../src/character';
import { startBattle, stepAuto } from '../../src/combat';
import { ENEMIES } from '../../src/data/enemies';
import { seededRng } from '../../src/gear';
import { newGame } from '../../src/state';
import { setRng } from '../../src/util';

afterEach(() => {
  setRng(Math.random);
});

function withEnemy(def: (typeof ENEMIES)[string], fn: () => void): void {
  ENEMIES[def.id] = def;
  try {
    fn();
  } finally {
    delete ENEMIES[def.id];
  }
}

function sampleMoves(
  def: (typeof ENEMIES)[string],
  setup: (b: ReturnType<typeof startBattle>, s: ReturnType<typeof newGame>) => void,
  seed: string,
  n: number,
  partySize = 1,
): Record<string, number> {
  const rng = seededRng(seed);
  setRng(rng);
  const counts: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    const s = newGame('P0', 'warrior');
    for (let j = 1; j < partySize; j++) {
      s.companions.push(createCharacter(`P${j}`, 'cleric', 5));
    }
    const b = startBattle(s, [{ id: def.id, level: 5 }]);
    b.actor = 'e0';
    b.phase = 'auto';
    b.skip = undefined;
    setup(b, s);
    const lenBefore = b.log.length;
    stepAuto(b, s);
    const line = b.log.slice(lenBefore).find((l) => l.includes('uses "') || l.includes('attacks')) ?? 'none';
    const match = /uses "([^"]+)"/.exec(line);
    const key = match ? match[1] : line.includes('attacks') ? 'BASIC' : 'OTHER';
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

describe('DES-82 enemy tactics', () => {
  it('switches single-target no-damage drainPatience move to highest-Patience member in 70% ± 3% of 10,000 fixed-seed draws', () => {
    const def = {
      id: 'testDrain',
      name: 'Drain Bot',
      plural: 'Drain Bots',
      icon: '🤖',
      hp: 200,
      power: 1,
      defense: 0,
      speed: 10,
      xp: 10,
      tier: 1 as const,
      line: '...',
      special: { name: 'Sigh', chance: 1, damageMult: 0, drainPatience: 10 },
    };
    withEnemy(def, () => {
      const switchRng = seededRng('des82-switch-10k');
      let hitHigh = 0;
      const N = 10000;
      for (let i = 0; i < N; i++) {
        const s = newGame('Low', 'warrior');
        const high = createCharacter('High', 'cleric', 5);
        s.companions.push(high);
        s.player.cur.patience = 20;
        high.cur.patience = 90;
        const b = startBattle(s, [{ id: def.id, level: 5 }]);
        b.party[0].statuses.taunt = 2; // wait: use deterministic draw order so initial target is ALWAYS Low (p0)
        delete b.party[0].statuses.taunt;
        b.actor = 'e0';
        b.phase = 'auto';
        b.skip = undefined;
        // Draw sequence inside enemyTurn:
        // 1: target selection (0 -> always selects Low/p0)
        // 2: special.chance (0 -> always triggers special)
        // 3: moveWeight selection (0 -> picks Sigh)
        // 4: switch chance(0.7) -> driven by fixed-seed RNG
        let call = 0;
        setRng(() => {
          call++;
          if (call <= 3) return 0;
          return switchRng();
        });
        stepAuto(b, s);
        if (high.cur.patience < 90) hitHigh++;
      }
      const ratio = hitHigh / N;
      expect(ratio).toBeGreaterThanOrEqual(0.67);
      expect(ratio).toBeLessThanOrEqual(0.73);
    });
  });

  it('respects special.chance (does not double special frequency)', () => {
    const def = {
      id: 'testChance',
      name: 'Chance Bot',
      plural: 'Chance Bots',
      icon: '🤖',
      hp: 200,
      power: 10,
      defense: 0,
      speed: 10,
      xp: 10,
      tier: 1 as const,
      line: '...',
      special: { name: 'Zap', chance: 0.25, damageMult: 1.2 },
    };
    withEnemy(def, () => {
      const counts = sampleMoves(def, () => {}, 'des82-chance-4k', 4000, 1);
      const ratio = (counts.Zap ?? 0) / 4000;
      expect(ratio).toBeGreaterThanOrEqual(0.22);
      expect(ratio).toBeLessThanOrEqual(0.28);
    });
  });

  it('weights healSelfPct: excluded at >=90% HP, 3x below 50% HP, 0.4x at 50-89% HP', () => {
    const def = {
      id: 'testHeal',
      name: 'Heal Bot',
      plural: 'Heal Bots',
      icon: '🤖',
      hp: 200,
      power: 10,
      defense: 0,
      speed: 10,
      xp: 10,
      tier: 1 as const,
      line: '...',
      special: { name: 'Patch', chance: 1, damageMult: 0, healSelfPct: 0.2 },
      moves: [{ name: 'Poke', chance: 1, damageMult: 1 }],
    };
    withEnemy(def, () => {
      const N = 2000;
      // >= 90% HP -> excluded
      const full = sampleMoves(def, (b) => { b.enemies[0].hp = b.enemies[0].maxHp; }, 'des82-heal-full', N);
      expect(full.Patch ?? 0).toBe(0);

      // < 50% HP -> weight 3 vs 1 -> 0.75
      const low = sampleMoves(def, (b) => { b.enemies[0].hp = Math.floor(b.enemies[0].maxHp * 0.4); }, 'des82-heal-low', N);
      expect((low.Patch ?? 0) / N).toBeGreaterThanOrEqual(0.71);
      expect((low.Patch ?? 0) / N).toBeLessThanOrEqual(0.79);

      // 50..89% HP -> weight 0.4 vs 1 -> 0.4/1.4 ≈ 0.2857
      const mid = sampleMoves(def, (b) => { b.enemies[0].hp = Math.floor(b.enemies[0].maxHp * 0.7); }, 'des82-heal-mid', N);
      expect((mid.Patch ?? 0) / N).toBeGreaterThanOrEqual(0.245);
      expect((mid.Patch ?? 0) / N).toBeLessThanOrEqual(0.325);
    });
  });

  it('weights aoe: 2x with >1 living member, 0.5x with 1 living member', () => {
    const def = {
      id: 'testAoe',
      name: 'AoE Bot',
      plural: 'AoE Bots',
      icon: '🤖',
      hp: 200,
      power: 10,
      defense: 0,
      speed: 10,
      xp: 10,
      tier: 1 as const,
      line: '...',
      special: { name: 'Blast', chance: 1, damageMult: 1, aoe: true },
      moves: [{ name: 'Poke', chance: 1, damageMult: 1 }],
    };
    withEnemy(def, () => {
      const N = 2000;
      const two = sampleMoves(def, () => {}, 'des82-aoe-two', N, 2);
      // 2 / (2 + 1) = 0.6667
      expect((two.Blast ?? 0) / N).toBeGreaterThanOrEqual(0.62);
      expect((two.Blast ?? 0) / N).toBeLessThanOrEqual(0.71);

      const one = sampleMoves(def, () => {}, 'des82-aoe-one', N, 1);
      // 0.5 / (0.5 + 1) = 0.3333
      expect((one.Blast ?? 0) / N).toBeGreaterThanOrEqual(0.29);
      expect((one.Blast ?? 0) / N).toBeLessThanOrEqual(0.38);
    });
  });

  it('weights selfStatus: 0 if active, 2x for dugIn below 60% HP, 1x otherwise', () => {
    const def = {
      id: 'testSelf',
      name: 'Self Bot',
      plural: 'Self Bots',
      icon: '🤖',
      hp: 200,
      power: 10,
      defense: 0,
      speed: 10,
      xp: 10,
      tier: 1 as const,
      line: '...',
      special: { name: 'Dig', chance: 1, damageMult: 0, selfStatus: 'dugIn' as const },
      moves: [{ name: 'Poke', chance: 1, damageMult: 1 }],
    };
    withEnemy(def, () => {
      const N = 2000;
      const active = sampleMoves(def, (b) => { b.enemies[0].statuses.dugIn = 2; }, 'des82-self-active', N);
      expect(active.Dig ?? 0).toBe(0);

      const low = sampleMoves(def, (b) => { b.enemies[0].hp = Math.floor(b.enemies[0].maxHp * 0.5); }, 'des82-self-low', N);
      // 2 / 3 = 0.6667
      expect((low.Dig ?? 0) / N).toBeGreaterThanOrEqual(0.62);
      expect((low.Dig ?? 0) / N).toBeLessThanOrEqual(0.71);

      const high = sampleMoves(def, (b) => { b.enemies[0].hp = b.enemies[0].maxHp; }, 'des82-self-high', N);
      // 1 / 2 = 0.5
      expect((high.Dig ?? 0) / N).toBeGreaterThanOrEqual(0.45);
      expect((high.Dig ?? 0) / N).toBeLessThanOrEqual(0.55);
    });
  });

  it('weights status moves: 0.6x if damageMult>=1, 0x if damageMult<1 when all have status or all are sanitized; full weight on mixed (R6/R-9)', () => {
    const statusDmg = {
      id: 'testStatDmg',
      name: 'Stat Bot',
      plural: 'Stat Bots',
      icon: '🤖',
      hp: 200,
      power: 10,
      defense: 0,
      speed: 10,
      xp: 10,
      tier: 1 as const,
      line: '...',
      special: { name: 'Slap', chance: 1, damageMult: 1, status: 'exhaustion' as const, aoe: false },
      moves: [{ name: 'Poke', chance: 1, damageMult: 1 }],
    };
    withEnemy(statusDmg, () => {
      const N = 2000;
      const already = sampleMoves(statusDmg, (b) => { b.party[0].statuses.exhaustion = 2; }, 'des82-stat-dmg', N);
      // 0.6 / (0.6 + 1) = 0.375
      expect((already.Slap ?? 0) / N).toBeGreaterThanOrEqual(0.33);
      expect((already.Slap ?? 0) / N).toBeLessThanOrEqual(0.42);
    });

    const statusOnlyAoe = {
      id: 'testStatOnly',
      name: 'Hex Bot',
      plural: 'Hex Bots',
      icon: '🤖',
      hp: 200,
      power: 10,
      defense: 0,
      speed: 10,
      xp: 10,
      tier: 1 as const,
      line: '...',
      special: { name: 'Hex', chance: 1, damageMult: 0, status: 'exhaustion' as const, aoe: true },
      moves: [{ name: 'Poke', chance: 1, damageMult: 1 }],
    };
    withEnemy(statusOnlyAoe, () => {
      const N = 1000;
      // All have status -> 0
      const allStat = sampleMoves(
        statusOnlyAoe,
        (b) => { b.party.forEach((p) => { p.statuses.exhaustion = 2; }); },
        'des82-stat-all',
        N,
        2,
      );
      expect(allStat.Hex ?? 0).toBe(0);

      // All sanitized -> 0
      const allSan = sampleMoves(
        statusOnlyAoe,
        (b) => { b.party.forEach((p) => { p.statuses.sanitized = 2; }); },
        'des82-san-all',
        N,
        2,
      );
      expect(allSan.Hex ?? 0).toBe(0);

      // R6/R-9: one has status, other is sanitized -> neither "every has status" nor "every is sanitized" -> full weight (2/(2+1) = 0.6667 because aoe=true!)
      const mixed = sampleMoves(
        statusOnlyAoe,
        (b) => {
          b.party[0].statuses.exhaustion = 2;
          b.party[1].statuses.sanitized = 2;
        },
        'des82-mixed',
        N,
        2,
      );
      expect((mixed.Hex ?? 0) / N).toBeGreaterThanOrEqual(0.61);
      expect((mixed.Hex ?? 0) / N).toBeLessThanOrEqual(0.72);
    });
  });

  it('weights drainPatience without damage as 0 when every target has Patience < 5, and falls back to basic attack when sum is 0', () => {
    const def = {
      id: 'testZero',
      name: 'Zero Bot',
      plural: 'Zero Bots',
      icon: '🤖',
      hp: 200,
      power: 20,
      defense: 0,
      speed: 10,
      xp: 10,
      tier: 1 as const,
      line: '...',
      special: { name: 'Drain', chance: 1, damageMult: 0, drainPatience: 10 },
    };
    withEnemy(def, () => {
      setRng(() => 0.5);
      const s = newGame('P', 'warrior');
      s.player.cur.patience = 4;
      s.player.cur.dignity = maxStats(s.player).dignity;
      const hpBefore = s.player.cur.dignity;
      const b = startBattle(s, [{ id: def.id, level: 5 }]);
      b.actor = 'e0';
      b.phase = 'auto';
      b.skip = undefined;
      stepAuto(b, s);
      expect(s.player.cur.dignity).toBeLessThan(hpBefore);
      expect(b.log.some((l) => l.includes('attacks'))).toBe(true);

      // With Patience = 5 it IS usable (weight 1)
      s.player.cur.patience = 5;
      const b2 = startBattle(s, [{ id: def.id, level: 5 }]);
      b2.actor = 'e0';
      b2.phase = 'auto';
      b2.skip = undefined;
      stepAuto(b2, s);
      expect(b2.log.some((l) => l.includes('uses "Drain"'))).toBe(true);
    });
  });
});
