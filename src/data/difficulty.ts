/**
 * Difficulty multipliers per player level (DES-18) and party-size enemy level bonus (FR-19).
 * Values between rows are linearly interpolated; below 1 or above 33 they clamp to the edge row.
 */
export interface DifficultyRow {
  level: number;
  hp: number;
  power: number;
  zoneHp: number;
  zonePower: number;
  coins: number;
}

export const DIFFICULTY_TABLE: DifficultyRow[] = [
  { level: 1, hp: 1.6, power: 3.05, zoneHp: 1, zonePower: 2.4, coins: 1.1 },
  { level: 3, hp: 1.7, power: 2.75, zoneHp: 1, zonePower: 2.2, coins: 1.3 },
  { level: 5, hp: 1.6, power: 2.3, zoneHp: 0.9, zonePower: 1.9, coins: 1 },
  { level: 12, hp: 1.7, power: 2.8, zoneHp: 0.9, zonePower: 2.2, coins: 1 },
  { level: 20, hp: 1.7, power: 2.75, zoneHp: 0.9, zonePower: 2.2, coins: 1 },
  { level: 33, hp: 2, power: 3.15, zoneHp: 1, zonePower: 3.05, coins: 1 },
];

export const FOE_LEVEL_MIN_PLAYER = 5;
export const FOE_LEVEL_BONUS_3 = 1;
export const FOE_LEVEL_BONUS_4 = 2;

export function difficultyAt(playerLevel: number, companions: number): Omit<DifficultyRow, 'level'> {
  let row: Omit<DifficultyRow, 'level'>;
  const first = DIFFICULTY_TABLE[0];
  const last = DIFFICULTY_TABLE[DIFFICULTY_TABLE.length - 1];
  if (playerLevel <= first.level) {
    row = { hp: first.hp, power: first.power, zoneHp: first.zoneHp, zonePower: first.zonePower, coins: first.coins };
  } else if (playerLevel >= last.level) {
    row = { hp: last.hp, power: last.power, zoneHp: last.zoneHp, zonePower: last.zonePower, coins: last.coins };
  } else {
    let lo = first;
    let hi = last;
    for (let i = 0; i < DIFFICULTY_TABLE.length - 1; i++) {
      if (playerLevel >= DIFFICULTY_TABLE[i].level && playerLevel <= DIFFICULTY_TABLE[i + 1].level) {
        lo = DIFFICULTY_TABLE[i];
        hi = DIFFICULTY_TABLE[i + 1];
        break;
      }
    }
    const t = (playerLevel - lo.level) / (hi.level - lo.level);
    const lerp = (a: number, b: number) => a + (b - a) * t;
    row = {
      hp: lerp(lo.hp, hi.hp),
      power: lerp(lo.power, hi.power),
      zoneHp: lerp(lo.zoneHp, hi.zoneHp),
      zonePower: lerp(lo.zonePower, hi.zonePower),
      coins: lerp(lo.coins, hi.coins),
    };
  }
  if (playerLevel === 1 && companions === 0) {
    return { hp: 1, power: 1, zoneHp: 1, zonePower: 1, coins: row.coins };
  }
  return row;
}
