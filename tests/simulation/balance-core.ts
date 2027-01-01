import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createCompanion } from '../../src/build';
import {
  canLearn,
  createUnique,
  gainXp,
  maxStats,
  xpToNext,
} from '../../src/character';
import { grantRewards, rollEncounter, startBattle, type Battle } from '../../src/combat';
import { CLASSES } from '../../src/data/classes';
import { cost } from '../../src/data/economy';
import { BASE_REST_KIND, REST_PROFILES } from '../../src/data/places';
import { HEX, oppositeClass, TALENTS, TALENT_IDS } from '../../src/data/talents';
import { ZONE_THEMES } from '../../src/data/zones';
import { makeGear } from '../../src/gear';
import { newGame } from '../../src/state';
import { setRng } from '../../src/util';
import { zoneWave } from '../../src/zones';
import type { AttrId, Character, ClassId, GameState, Zone } from '../../src/types';
import { autoplay, fixedSpend } from '../bot';

export const DIFFICULTY_LEVELS = [1, 3, 5, 12, 20, 33] as const;
export const COMPANION_MATRIX_LEVELS = [3, 5, 12, 20, 33] as const;
export const EXTRA_GROUP_LEVELS = [5, 12, 20, 33] as const;

export const REV8_TUTORIAL_ZONES: Record<number, Record<ClassId, number>> = {
  1: { barbarian: 90, rogue: 76, cleric: 76, bard: 90, wizard: 75, warrior: 75 },
  3: { barbarian: 89, rogue: 75, cleric: 82, bard: 95, wizard: 65, warrior: 73 },
  5: { barbarian: 48, rogue: 60, cleric: 65, bard: 58, wizard: 36, warrior: 56 },
  12: { barbarian: 44, rogue: 54, cleric: 31, bard: 67, wizard: 61, warrior: 59 },
  20: { barbarian: 37, rogue: 69, cleric: 29, bard: 48, wizard: 43, warrior: 54 },
  33: { barbarian: 35, rogue: 30, cleric: 68, bard: 43, wizard: 56, warrior: 47 },
};

export const REV8_TWO_COMP_ZONES: Record<number, Record<ClassId, number>> = {
  5: { barbarian: 74, rogue: 81, cleric: 77, bard: 76, wizard: 70, warrior: 67 },
  12: { barbarian: 77, rogue: 82, cleric: 69, bard: 86, wizard: 91, warrior: 78 },
  20: { barbarian: 76, rogue: 89, cleric: 70, bard: 81, wizard: 83, warrior: 82 },
  33: { barbarian: 73, rogue: 61, cleric: 87, bard: 70, wizard: 87, warrior: 73 },
};

/** DES-62 "Media con i 6 compagni" column (Bard L3 corrected to 62 on 29/12/2026, DESIGN-GAP-10). */
export const REV8_MATRIX_ROW_AVG: Record<number, Record<ClassId, number>> = {
  3: { barbarian: 77, rogue: 58, cleric: 66, bard: 62, wizard: 77, warrior: 66 },
  5: { barbarian: 47, rogue: 50, cleric: 41, bard: 40, wizard: 54, warrior: 39 },
  12: { barbarian: 37, rogue: 42, cleric: 33, bard: 38, wizard: 58, warrior: 41 },
  20: { barbarian: 32, rogue: 47, cleric: 30, bard: 26, wizard: 39, warrior: 30 },
  33: { barbarian: 33, rogue: 17, cleric: 46, bard: 15, wizard: 49, warrior: 14 },
};

export const REV8_COIN_SHARE: Record<number, number> = {
  1: 65,
  3: 65,
  5: 55,
  12: 54,
  20: 57,
  33: 53,
};

export const DES64_PACE_REF = { level1: 6, level9: 22, total: 780 } as const;

const WEAPON_FOR: Record<AttrId, string> = {
  audacity: 'newspaper',
  reflexes: 'trolley',
  thickSkin: 'bikeChain',
  bureaucratese: 'orgChart',
  streetSmarts: 'receipt',
  smallTalk: 'selfieStick',
};

function fnv1a(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function withSeed<T>(name: string, fn: () => T): T {
  const rng = mulberry32(fnv1a(name));
  const prev = Math.random;
  Math.random = rng;
  setRng(rng);
  try {
    return fn();
  } finally {
    Math.random = prev;
    setRng(Math.random);
  }
}

export function equipStandardWeapon(c: Character): void {
  if (c.level < 5) return;
  const attrs = CLASSES[c.classId].attrs;
  const best = (Object.keys(attrs) as AttrId[]).sort((a, b) => attrs[b] - attrs[a])[0];
  c.weapon = makeGear(WEAPON_FOR[best]);
  c.cur = { ...maxStats(c) };
}

export function levelUpPlayer(s: GameState, level: number): void {
  let need = 0;
  for (let l = 1; l < level; l++) need += xpToNext(l);
  if (need > 0) gainXp(s.player, need);
  fixedSpend(s.player);
  equipStandardWeapon(s.player);
  s.player.cur = { ...maxStats(s.player) };
}

export function makePartyGame(
  playerClass: ClassId,
  level: number,
  compClasses: ClassId[],
  includeChair = false,
): GameState {
  const s = newGame('T', playerClass);
  levelUpPlayer(s, level);
  for (const cc of compClasses) {
    const m = createCompanion(`c-${cc}-${level}`, cc, level);
    equipStandardWeapon(m);
    m.cur = { ...maxStats(m) };
    s.companions.push(m);
  }
  if (includeChair) {
    const chair = createUnique('committeeChair', level);
    equipStandardWeapon(chair);
    chair.cur = { ...maxStats(chair) };
    s.companions.push(chair);
  }
  s.coins = 100 * level;
  return s;
}

export function runFightOrThrow(
  b: Battle,
  s: GameState,
  label: string,
  level: number,
  runner: (b: Battle, s: GameState) => void = autoplay,
): void {
  runner(b, s);
  if (b.phase !== 'over') {
    throw new Error(`Battle did not finish within 800 steps: group=${label}, level=${level}`);
  }
}

export function computeMidRestRatio(level: number): number {
  let C = 0;
  let R = 0;
  for (const [kind, profile] of Object.entries(REST_PROFILES)) {
    if (kind === BASE_REST_KIND) continue;
    const mid = profile.tiers.find((t) => t.id === 'mid');
    if (!mid) continue;
    C += cost(mid.costPerLevel * level);
    R += mid.restore.dignity;
  }
  if (R <= 0) throw new Error(`Invalid mid-rest Dignity restore sum R=${R} at level=${level}`);
  return C / R;
}

export function computeCoinShare(P: number, M: number, level: number, label: string): number {
  if (!Number.isFinite(M) || M <= 0) {
    throw new Error(`Coin share cannot be computed: M=${M} (<= 0) for group=${label}, level=${level}`);
  }
  return (P * computeMidRestRatio(level)) / M;
}

export interface GroupStats {
  trials: number;
  wins: number;
  winPct: number;
  dignityLostPct: number;
  avgCoinsDelta: number;
  coinSharePct?: number;
}

export interface LevelDifficulty {
  level: number;
  normal: Record<ClassId, GroupStats>;
  zone: Record<ClassId, GroupStats>;
  zoneSpreadPts: number;
  coinSharePct: number;
  subgroups?: Record<string, { normal: GroupStats; zone: GroupStats }>;
  tutorialSolo?: {
    normal: Record<ClassId, GroupStats>;
    zone: Record<ClassId, GroupStats>;
    coinSharePct: number;
  };
}

export interface DifficultyResult {
  trialsPerClass: number;
  levels: Record<number, LevelDifficulty>;
  companionMatrix: Record<number, { trialsPerPair: number; grid: Record<ClassId, Record<ClassId, number>>; rowAvg: Record<ClassId, number> }>;
  fourMember: Record<number, { trialsPerClass: number; normalWinPct: Record<ClassId, number>; zoneWinPct: Record<ClassId, number>; avgNormalWinPct: number; avgZoneWinPct: number }>;
  committeeChair: Record<number, { trialsPerClass: number; soloZonePct: Record<ClassId, number>; withTutorialZonePct: Record<ClassId, number>; avgSoloPct: number; avgWithTutorialPct: number }>;
}

function runNormalTrials(
  playerClass: ClassId,
  level: number,
  compClasses: ClassId[],
  trials: number,
  label: string,
): { wins: number; lostSum: number; coinsSum: number } {
  let wins = 0;
  let lostSum = 0;
  let coinsSum = 0;
  for (let i = 0; i < trials; i++) {
    const s = makePartyGame(playerClass, level, compClasses);
    const coinsBefore = s.coins;
    const b = startBattle(s, rollEncounter(s));
    runFightOrThrow(b, s, label, level);
    if (b.outcome === 'win') wins++;
    const all = [s.player, ...s.companions];
    lostSum += all.reduce((a, c) => a + (1 - c.cur.dignity / maxStats(c).dignity), 0) / all.length;
    coinsSum += s.coins - coinsBefore;
  }
  return { wins, lostSum, coinsSum };
}

function runZoneTrials(
  playerClass: ClassId,
  level: number,
  compClasses: ClassId[],
  trials: number,
  label: string,
  includeChair = false,
): { wins: number; lostSum: number } {
  let wins = 0;
  let lostSum = 0;
  for (let i = 0; i < trials; i++) {
    const s = makePartyGame(playerClass, level, compClasses, includeChair);
    const theme = ZONE_THEMES[i % ZONE_THEMES.length];
    const z: Zone = { id: 'z', name: 'Z', theme: theme.key, lat: 0, lon: 0, found: true, wave: 0, cleared: false };
    let ok = true;
    for (let w = 0; w < 3 && ok; w++) {
      const b = startBattle(s, zoneWave(s, z, w), { hostile: true, zone: { id: 'z', wave: w, waves: 3 } });
      runFightOrThrow(b, s, `${label}:w${w + 1}`, level);
      ok = b.outcome === 'win';
    }
    if (ok) wins++;
    const all = [s.player, ...s.companions];
    lostSum += all.reduce((a, c) => a + (1 - c.cur.dignity / maxStats(c).dignity), 0) / all.length;
  }
  return { wins, lostSum };
}

const FOUR_MEMBER_PAIRS: readonly (readonly [number, number])[] = [
  [0, 1],
  [0, 2],
  [0, 3],
  [1, 2],
  [1, 3],
  [2, 3],
];

export function measureDifficulty(opts?: {
  trialsPerClass?: number;
  matrixTrials?: number;
  extraTrials?: number;
  levels?: readonly number[];
  classes?: readonly ClassId[];
}): DifficultyResult {
  const N = opts?.trialsPerClass ?? 1000;
  const M_N = opts?.matrixTrials ?? 500;
  const E_N = opts?.extraTrials ?? 500;
  const levels = opts?.levels ?? DIFFICULTY_LEVELS;
  const classes = opts?.classes ?? HEX;

  const outLevels: Record<number, LevelDifficulty> = {};

  for (const level of levels) {
    const normal = {} as Record<ClassId, GroupStats>;
    const zone = {} as Record<ClassId, GroupStats>;
    const subgroups: Record<string, { normal: GroupStats; zone: GroupStats }> = {};
    let levelLostSum = 0;
    let levelCoinsSum = 0;
    let levelNormalTrials = 0;

    for (const cls of classes) {
      const opp = oppositeClass(cls);
      if (level < 5) {
        const label = `${cls}+${opp}`;
        const nr = withSeed(`difficulty-normal|${level}|${cls}|${opp}|0`, () => runNormalTrials(cls, level, [opp], N, label));
        const zr = withSeed(`difficulty-zone|${level}|${cls}|${opp}|0`, () => runZoneTrials(cls, level, [opp], N, label));
        normal[cls] = {
          trials: N,
          wins: nr.wins,
          winPct: (nr.wins / N) * 100,
          dignityLostPct: (nr.lostSum / N) * 100,
          avgCoinsDelta: nr.coinsSum / N,
        };
        zone[cls] = {
          trials: N,
          wins: zr.wins,
          winPct: (zr.wins / N) * 100,
          dignityLostPct: (zr.lostSum / N) * 100,
          avgCoinsDelta: 0,
        };
        levelLostSum += nr.lostSum;
        levelCoinsSum += nr.coinsSum;
        levelNormalTrials += N;
      } else {
        const others = HEX.filter((c) => c !== cls && c !== opp);
        const perGroup = Math.floor(N / others.length);
        let nWins = 0, nLost = 0, nCoins = 0, nTotal = 0;
        let zWins = 0, zLost = 0, zTotal = 0;

        for (const extra of others) {
          const label = `${cls}+${opp}+${extra}`;
          const nr = withSeed(`difficulty-normal|${level}|${cls}|${opp}+${extra}|0`, () => runNormalTrials(cls, level, [opp, extra], perGroup, label));
          const zr = withSeed(`difficulty-zone|${level}|${cls}|${opp}+${extra}|0`, () => runZoneTrials(cls, level, [opp, extra], perGroup, label));
          subgroups[label] = {
            normal: {
              trials: perGroup,
              wins: nr.wins,
              winPct: (nr.wins / perGroup) * 100,
              dignityLostPct: (nr.lostSum / perGroup) * 100,
              avgCoinsDelta: nr.coinsSum / perGroup,
            },
            zone: {
              trials: perGroup,
              wins: zr.wins,
              winPct: (zr.wins / perGroup) * 100,
              dignityLostPct: (zr.lostSum / perGroup) * 100,
              avgCoinsDelta: 0,
            },
          };
          nWins += nr.wins; nLost += nr.lostSum; nCoins += nr.coinsSum; nTotal += perGroup;
          zWins += zr.wins; zLost += zr.lostSum; zTotal += perGroup;
        }

        normal[cls] = {
          trials: nTotal,
          wins: nWins,
          winPct: (nWins / nTotal) * 100,
          dignityLostPct: (nLost / nTotal) * 100,
          avgCoinsDelta: nCoins / nTotal,
        };
        zone[cls] = {
          trials: zTotal,
          wins: zWins,
          winPct: (zWins / zTotal) * 100,
          dignityLostPct: (zLost / zTotal) * 100,
          avgCoinsDelta: 0,
        };
        levelLostSum += nLost;
        levelCoinsSum += nCoins;
        levelNormalTrials += nTotal;
      }
    }

    const zPcts = classes.map((c) => zone[c].winPct);
    const zoneSpreadPts = Math.max(...zPcts) - Math.min(...zPcts);
    const P = levelLostSum / levelNormalTrials;
    const M = levelCoinsSum / levelNormalTrials;
    const coinSharePct = computeCoinShare(P, M, level, `all-L${level}`) * 100;

    const entry: LevelDifficulty = {
      level,
      normal,
      zone,
      zoneSpreadPts,
      coinSharePct,
      ...(level >= 5 ? { subgroups } : {}),
    };

    if (level >= 5) {
      const tutNormal = {} as Record<ClassId, GroupStats>;
      const tutZone = {} as Record<ClassId, GroupStats>;
      let tLost = 0, tCoins = 0, tTotal = 0;
      for (const cls of classes) {
        const opp = oppositeClass(cls);
        const label = `tutorial:${cls}+${opp}`;
        const nr = withSeed(`tutorial-normal|${level}|${cls}|${opp}|0`, () => runNormalTrials(cls, level, [opp], N, label));
        const zr = withSeed(`tutorial-zone|${level}|${cls}|${opp}|0`, () => runZoneTrials(cls, level, [opp], N, label));
        tutNormal[cls] = {
          trials: N,
          wins: nr.wins,
          winPct: (nr.wins / N) * 100,
          dignityLostPct: (nr.lostSum / N) * 100,
          avgCoinsDelta: nr.coinsSum / N,
        };
        tutZone[cls] = {
          trials: N,
          wins: zr.wins,
          winPct: (zr.wins / N) * 100,
          dignityLostPct: (zr.lostSum / N) * 100,
          avgCoinsDelta: 0,
        };
        tLost += nr.lostSum;
        tCoins += nr.coinsSum;
        tTotal += N;
      }
      entry.tutorialSolo = {
        normal: tutNormal,
        zone: tutZone,
        coinSharePct: computeCoinShare(tLost / tTotal, tCoins / tTotal, level, `tutorial-L${level}`) * 100,
      };
    }

    outLevels[level] = entry;
  }

  // 6x6 companion matrix
  const companionMatrix: DifficultyResult['companionMatrix'] = {};
  for (const level of COMPANION_MATRIX_LEVELS) {
    if (!levels.includes(level)) continue;
    const grid = {} as Record<ClassId, Record<ClassId, number>>;
    const rowAvg = {} as Record<ClassId, number>;
    for (const pCls of classes) {
      grid[pCls] = {} as Record<ClassId, number>;
      let sum = 0;
      for (const cCls of HEX) {
        const zr = withSeed(`matrix|${level}|${pCls}|${cCls}|0`, () =>
          runZoneTrials(pCls, level, [cCls], M_N, `matrix:${pCls}+${cCls}`),
        );
        const pct = (zr.wins / M_N) * 100;
        grid[pCls][cCls] = pct;
        sum += pct;
      }
      rowAvg[pCls] = sum / HEX.length;
    }
    companionMatrix[level] = { trialsPerPair: M_N, grid, rowAvg };
  }

  // 4-member party: all 6 unordered pairs of the other 4 classes, themes rotating independently (DES-62 / R7/R-9)
  const fourMember: DifficultyResult['fourMember'] = {};
  for (const level of EXTRA_GROUP_LEVELS) {
    if (!levels.includes(level)) continue;
    const normalWinPct = {} as Record<ClassId, number>;
    const zoneWinPct = {} as Record<ClassId, number>;
    let nSum = 0, zSum = 0;
    for (const cls of classes) {
      const opp = oppositeClass(cls);
      const others = HEX.filter((c) => c !== cls && c !== opp);
      const { nw, zw } = withSeed(`4p|${level}|${cls}|${opp}|0`, () => {
        let nWins = 0, zWins = 0;
        for (let i = 0; i < E_N; i++) {
          const [p0, p1] = FOUR_MEMBER_PAIRS[i % FOUR_MEMBER_PAIRS.length];
          const e1 = others[p0];
          const e2 = others[p1];
          const sN = makePartyGame(cls, level, [opp, e1, e2]);
          const bN = startBattle(sN, rollEncounter(sN));
          runFightOrThrow(bN, sN, `4p:${cls}+${opp}+${e1}+${e2}`, level);
          if (bN.outcome === 'win') nWins++;

          const sZ = makePartyGame(cls, level, [opp, e1, e2]);
          const theme = ZONE_THEMES[Math.floor(i / FOUR_MEMBER_PAIRS.length) % ZONE_THEMES.length];
          const z: Zone = { id: 'z', name: 'Z', theme: theme.key, lat: 0, lon: 0, found: true, wave: 0, cleared: false };
          let ok = true;
          for (let w = 0; w < 3 && ok; w++) {
            const bZ = startBattle(sZ, zoneWave(sZ, z, w), { hostile: true, zone: { id: 'z', wave: w, waves: 3 } });
            runFightOrThrow(bZ, sZ, `4p:${cls}+${opp}+${e1}+${e2}:w${w + 1}`, level);
            ok = bZ.outcome === 'win';
          }
          if (ok) zWins++;
        }
        return { nw: nWins, zw: zWins };
      });
      normalWinPct[cls] = (nw / E_N) * 100;
      zoneWinPct[cls] = (zw / E_N) * 100;
      nSum += normalWinPct[cls];
      zSum += zoneWinPct[cls];
    }
    fourMember[level] = {
      trialsPerClass: E_N,
      normalWinPct,
      zoneWinPct,
      avgNormalWinPct: nSum / classes.length,
      avgZoneWinPct: zSum / classes.length,
    };
  }

  // Committee Chair
  const committeeChair: DifficultyResult['committeeChair'] = {};
  for (const level of EXTRA_GROUP_LEVELS) {
    if (!levels.includes(level)) continue;
    const soloZonePct = {} as Record<ClassId, number>;
    const withTutorialZonePct = {} as Record<ClassId, number>;
    let sSum = 0, wSum = 0;
    for (const cls of classes) {
      const opp = oppositeClass(cls);
      const solo = withSeed(`chair|${level}|${cls}|none|0`, () => runZoneTrials(cls, level, [], E_N, `chair:${cls}`, true));
      const withTut = withSeed(`chair|${level}|${cls}|${opp}|0`, () => runZoneTrials(cls, level, [opp], E_N, `chair:${cls}+${opp}`, true));
      soloZonePct[cls] = (solo.wins / E_N) * 100;
      withTutorialZonePct[cls] = (withTut.wins / E_N) * 100;
      sSum += soloZonePct[cls];
      wSum += withTutorialZonePct[cls];
    }
    committeeChair[level] = {
      trialsPerClass: E_N,
      soloZonePct,
      withTutorialZonePct,
      avgSoloPct: sSum / classes.length,
      avgWithTutorialPct: wSum / classes.length,
    };
  }

  return {
    trialsPerClass: N,
    levels: outLevels,
    companionMatrix,
    fourMember,
    committeeChair,
  };
}

export interface PaceResult {
  trialsPerLevel: number;
  level1: number;
  level9: number;
  total: number;
  perLevel: Record<number, number>;
}

export function measurePace(trialsPerLevel = 20000): PaceResult {
  const perLevel: Record<number, number> = {};
  let total = 0;
  for (let L = 1; L < 33; L++) {
    const opp = oppositeClass('bard');
    const avgXp = withSeed(`pace|${L}|bard|${opp}|0`, () => {
      const s = newGame('T', 'bard');
      const comp = createCompanion(`pace-${L}`, opp, L);
      s.player.level = L;
      s.companions.push(comp);
      let xpSum = 0;
      for (let i = 0; i < trialsPerLevel; i++) {
        const specs = rollEncounter(s);
        const b = {
          enemies: specs.map((e) => ({ enemyId: e.id, level: e.level })),
          party: [
            { char: s.player, name: s.player.name, key: 'p0' },
            { char: comp, name: comp.name, key: 'p1' },
          ],
          hostile: false,
          boss: false,
        } as unknown as Battle;
        s.player.level = L;
        s.player.xp = 0;
        s.player.statPoints = 0;
        s.player.talentPoints = 0;
        s.player.cur.dignity = 1;
        comp.level = L;
        comp.xp = 0;
        comp.statPoints = 0;
        comp.talentPoints = 0;
        comp.cur.dignity = 1;
        s.log.length = 0;
        s.gear.length = 0;
        s.inventory = {};
        const r = grantRewards(b, s);
        xpSum += r.xp;
      }
      return xpSum / trialsPerLevel;
    });
    const fights = xpToNext(L) / avgXp;
    if (!Number.isFinite(fights) || fights <= 0) {
      throw new Error(`Invalid pace figure at level ${L}: avgXp=${avgXp}, fights=${fights}`);
    }
    perLevel[L] = fights;
    total += fights;
  }
  return {
    trialsPerLevel,
    level1: perLevel[1],
    level9: perLevel[9],
    total,
    perLevel,
  };
}

export interface BuildsResult {
  trialsPerLevel: number;
  pureAt12Pct: number;
  threePlusAt21Pct: number;
  pureAt12ByClass: Record<ClassId, number>;
  threePlusAt21ByClass: Record<ClassId, number>;
}

function hasSpendableTalent(c: Character): boolean {
  if (c.talentPoints <= 0) return false;
  return TALENT_IDS.some((id) => !c.talents.includes(id) && canLearn(c, id).ok);
}

export function assertNoUnspentAt33(c: Character): void {
  if (c.statPoints > 0 || hasSpendableTalent(c)) {
    throw new Error(
      `Companion has unspent points at level 33: id=${c.id}, class=${c.classId}, statPoints=${c.statPoints}, talentPoints=${c.talentPoints}`,
    );
  }
}

export function measureBuilds(trialsPerLevel = 4000): BuildsResult {
  const pureCounts = Object.fromEntries(HEX.map((c) => [c, 0])) as Record<ClassId, number>;
  const classCounts12 = Object.fromEntries(HEX.map((c) => [c, 0])) as Record<ClassId, number>;
  let pureTotal = 0;

  withSeed('builds|12|all|none|0', () => {
    for (let i = 0; i < trialsPerLevel; i++) {
      const cls = HEX[i % HEX.length];
      const c = createCompanion(`b12-${i}`, cls, 12);
      classCounts12[cls]++;
      const cones = new Set(c.talents.map((id) => TALENTS[id].cone));
      const isPure = cones.size === 1 && cones.has(cls);
      if (isPure) {
        pureTotal++;
        pureCounts[cls]++;
      }
    }
  });

  const threeCounts = Object.fromEntries(HEX.map((c) => [c, 0])) as Record<ClassId, number>;
  const classCounts21 = Object.fromEntries(HEX.map((c) => [c, 0])) as Record<ClassId, number>;
  let threeTotal = 0;

  withSeed('builds|21|all|none|0', () => {
    for (let i = 0; i < trialsPerLevel; i++) {
      const cls = HEX[i % HEX.length];
      const c = createCompanion(`b21-${i}`, cls, 21);
      classCounts21[cls]++;
      const cones = new Set(c.talents.map((id) => TALENTS[id].cone));
      cones.add(cls);
      if (cones.size >= 3) {
        threeTotal++;
        threeCounts[cls]++;
      }
    }
  });

  // Verify no unspent points remain at level 33 across all trialsPerLevel companions (R7/R-7).
  withSeed('builds|33|all|none|0', () => {
    for (let i = 0; i < trialsPerLevel; i++) {
      const cls = HEX[i % HEX.length];
      const c = createCompanion(`b33-${i}`, cls, 33);
      assertNoUnspentAt33(c);
    }
  });

  const pureAt12ByClass = Object.fromEntries(
    HEX.map((c) => [c, (pureCounts[c] / Math.max(1, classCounts12[c])) * 100]),
  ) as Record<ClassId, number>;
  const threePlusAt21ByClass = Object.fromEntries(
    HEX.map((c) => [c, (threeCounts[c] / Math.max(1, classCounts21[c])) * 100]),
  ) as Record<ClassId, number>;

  return {
    trialsPerLevel,
    pureAt12Pct: (pureTotal / trialsPerLevel) * 100,
    threePlusAt21Pct: (threeTotal / trialsPerLevel) * 100,
    pureAt12ByClass,
    threePlusAt21ByClass,
  };
}

export interface BalanceReport {
  difficulty?: DifficultyResult;
  pace?: PaceResult;
  builds?: BuildsResult;
}

export interface MetricCheck {
  key: string;
  label: string;
  value: number;
  target: string;
  inTarget: boolean;
  previous?: number;
  diff?: number;
}

export const EXPECTED_PARTS = ['difficulty', 'pace', 'builds'] as const;

export interface Evaluation {
  hasPrevious: boolean;
  previousStatus: 'present' | 'missing' | 'unreadable';
  missingParts: (keyof BalanceReport)[];
  metrics: MetricCheck[];
  outOfTarget: MetricCheck[];
  text: string;
}

const PARTS_DIR = resolve(process.cwd(), 'balance.parts');
export const BALANCE_JSON_PATH = resolve(process.cwd(), 'balance.json');

export function clearParts(dir = PARTS_DIR): void {
  if (existsSync(dir)) {
    rmSync(dir, { recursive: true, force: true });
  }
  mkdirSync(dir, { recursive: true });
}

export function savePart(name: keyof BalanceReport, data: unknown, dir = PARTS_DIR): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, `${name}.json`), JSON.stringify(data, null, 2), 'utf-8');
}

export function loadMergedReport(dir = PARTS_DIR): BalanceReport {
  const report: BalanceReport = {};
  for (const name of EXPECTED_PARTS) {
    const p = resolve(dir, `${name}.json`);
    if (existsSync(p)) {
      report[name] = JSON.parse(readFileSync(p, 'utf-8'));
    }
  }
  return report;
}

export function saveBalanceJson(report: BalanceReport, path = BALANCE_JSON_PATH): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(report, null, 2), 'utf-8');
}

export function loadBalanceJsonWithStatus(path = BALANCE_JSON_PATH): {
  status: 'present' | 'missing' | 'unreadable';
  report: BalanceReport | null;
} {
  if (!existsSync(path)) return { status: 'missing', report: null };
  try {
    const raw = readFileSync(path, 'utf-8');
    if (!raw.trim()) return { status: 'unreadable', report: null };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { status: 'unreadable', report: null };
    }
    return { status: 'present', report: parsed as BalanceReport };
  } catch {
    return { status: 'unreadable', report: null };
  }
}

export function loadBalanceJson(path = BALANCE_JSON_PATH): BalanceReport | null {
  return loadBalanceJsonWithStatus(path).report;
}

function fmtDiff(diff?: number): string {
  if (diff === undefined || !Number.isFinite(diff)) return '';
  return ` (diff ${diff >= 0 ? '+' : ''}${diff.toFixed(1)})`;
}

export function evaluateBalanceReport(
  current: BalanceReport,
  previous: BalanceReport | null,
  previousStatus?: 'present' | 'missing' | 'unreadable',
): Evaluation {
  const status = previousStatus ?? (previous ? 'present' : 'missing');
  const missingParts = EXPECTED_PARTS.filter((k) => !current[k]);
  const metrics: MetricCheck[] = [];
  const push = (
    key: string,
    label: string,
    value: number,
    inTarget: boolean,
    target: string,
    prev?: number,
  ) => {
    const hasPrev = typeof prev === 'number' && Number.isFinite(prev);
    metrics.push({
      key,
      label,
      value,
      target,
      inTarget,
      ...(hasPrev ? { previous: prev, diff: value - prev! } : {}),
    });
  };

  if (current.difficulty) {
    for (const level of Object.keys(current.difficulty.levels).map(Number).sort((a, b) => a - b)) {
      const ld = current.difficulty.levels[level];
      const pd = previous?.difficulty?.levels?.[level];

      for (const cls of HEX) {
        const nw = ld.normal[cls].winPct;
        push(
          `L${level}.${cls}.normalWin`,
          `L${level} ${cls} normal win %`,
          nw,
          nw >= 90 && nw <= 98,
          '90–98%',
          pd?.normal?.[cls]?.winPct,
        );
        const dl = ld.normal[cls].dignityLostPct;
        push(
          `L${level}.${cls}.dignityLost`,
          `L${level} ${cls} Dignity lost %`,
          dl,
          dl >= 20 && dl <= 35,
          '20–35%',
          pd?.normal?.[cls]?.dignityLostPct,
        );
        const zw = ld.zone[cls].winPct;
        if (level < 5) {
          push(
            `L${level}.${cls}.zoneWin`,
            `L${level} ${cls} Zone win %`,
            zw,
            zw >= 75 && zw <= 90,
            '75–90%',
            pd?.zone?.[cls]?.winPct,
          );
        } else {
          push(
            `L${level}.${cls}.zoneWin`,
            `L${level} ${cls} Zone win % (2 comp)`,
            zw,
            zw >= 60 && zw <= 90,
            '60–90%',
            pd?.zone?.[cls]?.winPct,
          );
          if (ld.tutorialSolo) {
            const tw = ld.tutorialSolo.zone[cls].winPct;
            push(
              `L${level}.${cls}.tutorialZoneWin`,
              `L${level} ${cls} Zone win % (tutorial)`,
              tw,
              tw >= 40 && tw <= 70,
              '40–70%',
              pd?.tutorialSolo?.zone?.[cls]?.winPct,
            );
          }
        }
      }

      push(
        `L${level}.zoneSpread`,
        `L${level} Zone spread (pts)`,
        ld.zoneSpreadPts,
        ld.zoneSpreadPts <= 20,
        '≤ 20',
        pd?.zoneSpreadPts,
      );
      push(
        `L${level}.coinShare`,
        `L${level} coin share %`,
        ld.coinSharePct,
        ld.coinSharePct >= 30 && ld.coinSharePct <= 70,
        '30–70%',
        pd?.coinSharePct,
      );
    }
  }

  if (current.pace) {
    const p = current.pace;
    const pp = previous?.pace;
    push('pace.level1', 'Pace L1 fights', p.level1, p.level1 >= 5.4 && p.level1 <= 6.6, '5.4–6.6', pp?.level1);
    push('pace.level9', 'Pace L9 fights', p.level9, p.level9 >= 19.8 && p.level9 <= 24.2, '19.8–24.2', pp?.level9);
    push('pace.total', 'Pace 1→33 total', p.total, p.total >= 702 && p.total <= 858, '702–858', pp?.total);
  }

  if (current.builds) {
    const b = current.builds;
    const pb = previous?.builds;
    push('builds.pure12', 'Pure class L12 %', b.pureAt12Pct, b.pureAt12Pct >= 65 && b.pureAt12Pct <= 75, '65–75%', pb?.pureAt12Pct);
    push('builds.three21', '3+ classes L21 %', b.threePlusAt21Pct, b.threePlusAt21Pct <= 2, '≤ 2%', pb?.threePlusAt21Pct);
  }

  const outOfTarget = metrics.filter((m) => !m.inTarget);
  const byKey = new Map(metrics.map((m) => [m.key, m]));
  const lines: string[] = [];
  lines.push('# Balance report');
  if (status === 'present') {
    lines.push('Previous balance.json: present (diffs shown as current - previous).');
  } else if (status === 'unreadable') {
    lines.push('Previous balance.json: unreadable (file exists but could not be parsed).');
  } else {
    lines.push('Previous balance.json: missing (no previous report to compare against).');
  }
  if (missingParts.length > 0) {
    lines.push(`MISSING parts: ${missingParts.join(', ')}`);
  }
  lines.push(`Metrics checked: ${metrics.length} · Out of target: ${outOfTarget.length}`);

  if (outOfTarget.length > 0) {
    lines.push('\n## Out of target');
    for (const m of outOfTarget) {
      lines.push(`- [OUT] ${m.label}: ${m.value.toFixed(1)} vs ${m.target}${fmtDiff(m.diff)}`);
    }
  }

  if (current.difficulty) {
    lines.push(`\n## Difficulty & Coins (DES-62 / DES-63, n=${current.difficulty.trialsPerClass}/class)`);
    for (const level of Object.keys(current.difficulty.levels).map(Number).sort((a, b) => a - b)) {
      const ld = current.difficulty.levels[level];
      const nRow = HEX.map((c) => `${c}:${ld.normal[c].winPct.toFixed(1)}%${fmtDiff(byKey.get(`L${level}.${c}.normalWin`)?.diff)}`).join(' ');
      const dRow = HEX.map((c) => `${c}:${ld.normal[c].dignityLostPct.toFixed(1)}%${fmtDiff(byKey.get(`L${level}.${c}.dignityLost`)?.diff)}`).join(' ');
      const zRow = HEX.map((c) => `${c}:${ld.zone[c].winPct.toFixed(1)}%${fmtDiff(byKey.get(`L${level}.${c}.zoneWin`)?.diff)}`).join(' ');
      lines.push(`L${level} normal win: ${nRow}`);
      lines.push(`L${level} dignity lost: ${dRow}`);
      lines.push(
        `L${level} zone win: ${zRow} | spread ${ld.zoneSpreadPts.toFixed(1)}${fmtDiff(byKey.get(`L${level}.zoneSpread`)?.diff)} | coins ${ld.coinSharePct.toFixed(1)}%${fmtDiff(byKey.get(`L${level}.coinShare`)?.diff)}`,
      );
      if (ld.tutorialSolo) {
        const tnRow = HEX.map((c) => `${c}:${ld.tutorialSolo!.normal[c].winPct.toFixed(1)}%`).join(' ');
        const tdRow = HEX.map((c) => `${c}:${ld.tutorialSolo!.normal[c].dignityLostPct.toFixed(1)}%`).join(' ');
        const tRow = HEX.map((c) => `${c}:${ld.tutorialSolo!.zone[c].winPct.toFixed(1)}%${fmtDiff(byKey.get(`L${level}.${c}.tutorialZoneWin`)?.diff)}`).join(' ');
        lines.push(`L${level} tutorial solo normal win: ${tnRow}`);
        lines.push(`L${level} tutorial solo dignity lost: ${tdRow}`);
        lines.push(`L${level} tutorial solo zone: ${tRow} | coins ${ld.tutorialSolo.coinSharePct.toFixed(1)}%`);
      }
      if (ld.subgroups) {
        const sg = Object.entries(ld.subgroups)
          .map(([k, v]) => `${k}(n=${v.normal.trials}):N=${v.normal.winPct.toFixed(1)}%/Z=${v.zone.winPct.toFixed(1)}%`)
          .join(', ');
        lines.push(`L${level} subgroups: ${sg}`);
      }
    }

    lines.push('\n## Companion 6x6 Zone matrix');
    for (const [lvl, m] of Object.entries(current.difficulty.companionMatrix)) {
      lines.push(`L${lvl} (n=${m.trialsPerPair}/pair):`);
      for (const pCls of HEX) {
        const cells = HEX.map((cCls) => m.grid[pCls][cCls].toFixed(1)).join(' ');
        lines.push(`  ${pCls.padEnd(9)} ${cells} | avg ${m.rowAvg[pCls].toFixed(1)}`);
      }
    }

    lines.push('\n## Four-member party (FR-19)');
    for (const [lvl, f] of Object.entries(current.difficulty.fourMember)) {
      const ld = current.difficulty.levels[Number(lvl)];
      const avg3N = ld ? HEX.reduce((a, c) => a + ld.normal[c].winPct, 0) / HEX.length : 0;
      const avg3Z = ld ? HEX.reduce((a, c) => a + ld.zone[c].winPct, 0) / HEX.length : 0;
      lines.push(`L${lvl} (n=${f.trialsPerClass}/class): avg normal ${f.avgNormalWinPct.toFixed(1)}% (3p: ${avg3N.toFixed(1)}%), avg zone ${f.avgZoneWinPct.toFixed(1)}% (3p: ${avg3Z.toFixed(1)}%)`);
    }

    lines.push('\n## Committee Chair (FR-62)');
    for (const [lvl, c] of Object.entries(current.difficulty.committeeChair)) {
      const ld = current.difficulty.levels[Number(lvl)];
      const avgTutZ = ld?.tutorialSolo ? HEX.reduce((a, cl) => a + ld.tutorialSolo!.zone[cl].winPct, 0) / HEX.length : 0;
      const avg3Z = ld ? HEX.reduce((a, cl) => a + ld.zone[cl].winPct, 0) / HEX.length : 0;
      lines.push(`L${lvl} (n=${c.trialsPerClass}/class): avg solo zone ${c.avgSoloPct.toFixed(1)}% (tut: ${avgTutZ.toFixed(1)}%), avg w/ tutorial ${c.avgWithTutorialPct.toFixed(1)}% (3p: ${avg3Z.toFixed(1)}%)`);
    }
  }

  if (current.pace) {
    const p = current.pace;
    lines.push(`\n## XP Pace (DES-64, n=${p.trialsPerLevel}/level)`);
    lines.push(
      `L1: ${p.level1.toFixed(2)}${fmtDiff(byKey.get('pace.level1')?.diff)} (ref 6) · L9: ${p.level9.toFixed(2)}${fmtDiff(byKey.get('pace.level9')?.diff)} (ref 22) · Total 1->33: ${p.total.toFixed(1)}${fmtDiff(byKey.get('pace.total')?.diff)} (ref 780)`,
    );
  }

  if (current.builds) {
    const b = current.builds;
    lines.push(`\n## Builds (DES-78, n=${b.trialsPerLevel}/level)`);
    lines.push(`Pure at L12: ${b.pureAt12Pct.toFixed(1)}%${fmtDiff(byKey.get('builds.pure12')?.diff)} (${HEX.map((c) => `${c}:${b.pureAt12ByClass[c].toFixed(1)}%`).join(' ')})`);
    lines.push(`3+ at L21: ${b.threePlusAt21Pct.toFixed(1)}%${fmtDiff(byKey.get('builds.three21')?.diff)} (${HEX.map((c) => `${c}:${b.threePlusAt21ByClass[c].toFixed(1)}%`).join(' ')})`);
  }

  return {
    hasPrevious: status === 'present',
    previousStatus: status,
    missingParts,
    metrics,
    outOfTarget,
    text: lines.join('\n'),
  };
}
