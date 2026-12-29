import type { Battle, Combatant } from './combat';
import { ENEMIES } from './data/enemies';
import type { Character, GameState, Stats } from './types';

export type SavedCombatant = Omit<Combatant, 'char'> & { charId?: string };

export interface SavedBattleBefore {
  coins: number;
  inventory: Record<string, number>;
  gear: string[];
  cur: Record<string, Stats>;
}

/**
 * Serializable representation of an in-progress Battle (DES-2).
 * Stored in GameState.battle (null outside combat or inside a Zone).
 */
export interface SavedBattle {
  build: string;
  origin: { lat: number; lon: number } | null;
  party: SavedCombatant[];
  enemies: SavedCombatant[];
  actor: string;
  time: number;
  turnNo: number;
  round: number;
  log: string[];
  boss: boolean;
  hostile: boolean;
  phase: 'input' | 'auto';
  spawnId?: string;
  story?: boolean;
  skip?: string;
  extraTurn?: string;
  enemyActed?: boolean;
  bonusTurn?: string;
  before: SavedBattleBefore;
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function allNumbersFinite(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(allNumbersFinite);
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      if (!allNumbersFinite(v)) return false;
    }
  }
  return true;
}

function isStats(value: unknown): value is Stats {
  if (!value || typeof value !== 'object') return false;
  const r = value as Record<string, unknown>;
  return (
    typeof r.dignity === 'number' && Number.isFinite(r.dignity) &&
    typeof r.caffeine === 'number' && Number.isFinite(r.caffeine) &&
    typeof r.patience === 'number' && Number.isFinite(r.patience)
  );
}

function isValidBefore(value: unknown): value is SavedBattleBefore {
  if (!value || typeof value !== 'object') return false;
  const r = value as Record<string, unknown>;
  if (typeof r.coins !== 'number' || !Number.isFinite(r.coins) || r.coins < 0) return false;
  if (!r.inventory || typeof r.inventory !== 'object' || Array.isArray(r.inventory)) return false;
  for (const v of Object.values(r.inventory as Record<string, unknown>)) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return false;
  }
  if (!Array.isArray(r.gear) || !r.gear.every((g) => typeof g === 'string')) return false;
  if (!r.cur || typeof r.cur !== 'object' || Array.isArray(r.cur)) return false;
  for (const v of Object.values(r.cur as Record<string, unknown>)) {
    if (!isStats(v)) return false;
  }
  return true;
}

export function captureBefore(s: GameState): SavedBattleBefore {
  const cur: Record<string, Stats> = {};
  for (const c of [s.player, ...s.companions]) {
    cur[c.id] = { dignity: c.cur.dignity, caffeine: c.cur.caffeine, patience: c.cur.patience };
  }
  return {
    coins: s.coins,
    inventory: { ...s.inventory },
    gear: s.gear.map((g) => g.uid),
    cur,
  };
}

function clonePlain<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export function toSavedBattle(
  b: Battle,
  origin: { lat: number; lon: number } | null,
  before: SavedBattleBefore,
  build: string,
): SavedBattle | null {
  if (b.zone) return null;
  if (b.phase !== 'input' && b.phase !== 'auto') return null;

  const party: SavedCombatant[] = b.party.map((c) => {
    const { char, ...rest } = c;
    const saved = clonePlain(rest) as SavedCombatant;
    if (char) saved.charId = char.id;
    return saved;
  });

  const enemies: SavedCombatant[] = b.enemies.map((c) => {
    const { char: _char, ...rest } = c;
    return clonePlain(rest) as SavedCombatant;
  });

  const sb: SavedBattle = {
    build,
    origin: origin ? { lat: origin.lat, lon: origin.lon } : null,
    party,
    enemies,
    actor: b.actor,
    time: b.time,
    turnNo: b.turnNo,
    round: b.round,
    log: b.log.slice(),
    boss: b.boss,
    hostile: b.hostile,
    phase: b.phase,
    before: clonePlain(before),
  };

  if (b.spawnId !== undefined) sb.spawnId = b.spawnId;
  if (b.story !== undefined) sb.story = b.story;
  if (b.skip !== undefined) sb.skip = b.skip;
  if (b.extraTurn !== undefined) sb.extraTurn = b.extraTurn;
  if (b.enemyActed !== undefined) sb.enemyActed = b.enemyActed;
  if (b.bonusTurn !== undefined) sb.bonusTurn = b.bonusTurn;

  return sb;
}

export function canRestoreBattle(sb: unknown, s: GameState, build: string): sb is SavedBattle {
  if (!sb || typeof sb !== 'object' || Array.isArray(sb)) return false;
  const r = sb as Record<string, unknown>;
  if (r.build !== build) return false;
  if (r.phase !== 'input' && r.phase !== 'auto') return false;
  if (!Array.isArray(r.party) || !Array.isArray(r.enemies)) return false;
  if (r.party.length === 0 || r.enemies.length === 0) return false;
  if (typeof r.actor !== 'string' || !r.actor) return false;
  if (!Array.isArray(r.log) || !r.log.every((l) => typeof l === 'string')) return false;
  if (typeof r.boss !== 'boolean' || typeof r.hostile !== 'boolean') return false;
  if (typeof r.time !== 'number' || typeof r.turnNo !== 'number' || typeof r.round !== 'number') return false;
  if (!allNumbersFinite(r)) return false;

  const roster = new Set<string>([s.player.id, ...s.companions.map((c) => c.id)]);
  const keys = new Set<string>();

  for (const item of r.party) {
    if (!item || typeof item !== 'object') return false;
    const c = item as Record<string, unknown>;
    if (typeof c.key !== 'string' || !c.key) return false;
    if (typeof c.charId !== 'string' || !roster.has(c.charId)) return false;
    if (typeof c.next !== 'number' || !Number.isFinite(c.next)) return false;
    if (typeof c.hp !== 'number' || !Number.isFinite(c.hp)) return false;
    if (typeof c.maxHp !== 'number' || !Number.isFinite(c.maxHp)) return false;
    keys.add(c.key);
  }

  for (const item of r.enemies) {
    if (!item || typeof item !== 'object') return false;
    const c = item as Record<string, unknown>;
    if (typeof c.key !== 'string' || !c.key) return false;
    if (typeof c.enemyId !== 'string' || !hasOwn(ENEMIES, c.enemyId)) return false;
    if (typeof c.next !== 'number' || !Number.isFinite(c.next)) return false;
    if (typeof c.hp !== 'number' || !Number.isFinite(c.hp)) return false;
    if (typeof c.maxHp !== 'number' || !Number.isFinite(c.maxHp)) return false;
    keys.add(c.key);
  }

  if (!keys.has(r.actor)) return false;
  if (!isValidBefore(r.before)) return false;

  return true;
}

export function fromSavedBattle(sb: SavedBattle, s: GameState): Battle {
  const byId = new Map<string, Character>();
  for (const c of [s.player, ...s.companions]) byId.set(c.id, c);

  const party: Combatant[] = sb.party.map((sc) => {
    const { charId, ...rest } = sc;
    const c = clonePlain(rest) as Combatant;
    if (charId !== undefined) {
      const ch = byId.get(charId);
      if (ch) c.char = ch;
    }
    return c;
  });

  const enemies: Combatant[] = sb.enemies.map((sc) => {
    const { charId: _charId, ...rest } = sc;
    return clonePlain(rest) as Combatant;
  });

  const b: Battle = {
    party,
    enemies,
    actor: sb.actor,
    time: sb.time,
    turnNo: sb.turnNo,
    round: sb.round,
    log: sb.log.slice(),
    outcome: null,
    boss: sb.boss,
    hostile: sb.hostile,
    phase: sb.phase,
  };

  if (sb.spawnId !== undefined) b.spawnId = sb.spawnId;
  if (sb.story !== undefined) b.story = sb.story;
  if (sb.skip !== undefined) b.skip = sb.skip;
  if (sb.extraTurn !== undefined) b.extraTurn = sb.extraTurn;
  if (sb.enemyActed !== undefined) b.enemyActed = sb.enemyActed;
  if (sb.bonusTurn !== undefined) b.bonusTurn = sb.bonusTurn;

  return b;
}

export function revertBattleBefore(s: GameState, before: unknown): void {
  if (!isValidBefore(before)) return;
  s.coins = before.coins;
  s.inventory = { ...before.inventory };
  const allowedGear = new Set(before.gear);
  s.gear = s.gear.filter((g) => allowedGear.has(g.uid));
  for (const c of [s.player, ...s.companions]) {
    const st = before.cur[c.id];
    if (st) c.cur = { dignity: st.dignity, caffeine: st.caffeine, patience: st.patience };
  }
}

export function restoreBattle(
  sb: unknown,
  s: GameState,
  build: string,
): { battle: Battle | null; dropped: boolean; spawnId?: string } {
  if (sb === null || sb === undefined) return { battle: null, dropped: false };
  if (canRestoreBattle(sb, s, build)) {
    return { battle: fromSavedBattle(sb, s), dropped: false };
  }
  const rec = (sb && typeof sb === 'object' && !Array.isArray(sb))
    ? (sb as Record<string, unknown>)
    : undefined;
  revertBattleBefore(s, rec?.before);
  const spawnId = typeof rec?.spawnId === 'string' && rec.spawnId ? rec.spawnId : undefined;
  return { battle: null, dropped: true, spawnId };
}
