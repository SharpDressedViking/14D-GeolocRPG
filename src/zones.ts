import { dropGear, grantItem } from './gear';
import { income } from './data/economy';
import { noteCoins } from './journal';
import { baseShareXp, gainXp } from './character';
import type { EnemySpec } from './combat';
import { MAX_LEVEL } from './data/classes';
import { CONSUMABLE_IDS } from './data/items';
import { ZONE_CHEST, ZONE_RULES, ZONE_THEME_BY_KEY, ZONE_THEMES, type ZoneTheme } from './data/zones';
import { addLog, party, setCooldown } from './state';
import type { GameState, Poi, Zone } from './types';
import { ENEMIES, ZONE_BOSS_IDS, enemiesForLevel } from './data/enemies';
import { chance, distance, pick, rand, randInt } from './util';
import { localDay } from './walk';

const M_PER_DEG = 111320;
const toRad = (d: number) => (d * Math.PI) / 180;

function rowOf(lat: number): number {
  return Math.floor((lat * M_PER_DEG) / ZONE_RULES.cellSize);
}
function lonScale(row: number): number {
  const centreLat = ((row + 0.5) * ZONE_RULES.cellSize) / M_PER_DEG;
  return M_PER_DEG * Math.cos(toRad(centreLat));
}
export function cellOf(p: { lat: number; lon: number }): { row: number; col: number } {
  const row = rowOf(p.lat);
  return { row, col: Math.floor((p.lon * lonScale(row)) / ZONE_RULES.cellSize) };
}
const keyOf = (c: { row: number; col: number }) => `${c.row}:${c.col}`;

function randomPointIn(c: { row: number; col: number }): { lat: number; lon: number } {
  const size = ZONE_RULES.cellSize;
  // keep a margin so zones don't cluster on cell borders
  const lat = ((c.row + 0.15 + rand() * 0.7) * size) / M_PER_DEG;
  const lon = ((c.col + 0.15 + rand() * 0.7) * size) / lonScale(c.row);
  return { lat, lon };
}

function generateCell(s: GameState, c: { row: number; col: number }, pois: Poi[]): Zone | null {
  if (!chance(ZONE_RULES.chancePerCell)) return null;
  const key = keyOf(c);
  const anchors = pois.filter((p) => p.type === 'hostile' && keyOf(cellOf(p)) === key);
  let theme: ZoneTheme;
  let at: { lat: number; lon: number };
  let place: string | undefined;
  const generic = ZONE_THEMES.filter((t) => t.kinds.length === 0);
  if (anchors.length) {
    const a = pick(anchors);
    const fitting = ZONE_THEMES.filter((t) => a.kind && t.kinds.includes(a.kind));
    theme = pick(fitting.length ? fitting : generic);
    at = { lat: a.lat, lon: a.lon };
    place = a.name;
  } else {
    theme = pick(generic);
    at = randomPointIn(c);
  }
  return {
    id: `z${s.zones.day}:${key}`,
    name: pick(theme.names),
    theme: theme.key,
    place,
    ...at,
    found: false,
    wave: 0,
    cleared: false,
  };
}

/**
 * Keeps today's zones around the player: resets at local midnight, generates the 3x3 cells around
 * the player once per day (only once places are loaded, so zones can sit on real parks and car parks),
 * and reveals zones within walking distance. Returns the zones revealed by this call.
 */
export function updateZones(
  s: GameState,
  at: { lat: number; lon: number },
  pois: Poi[],
  poisReady: boolean,
  now = Date.now(),
): { changed: boolean; revealed: Zone[] } {
  let changed = false;
  const day = localDay(now);
  if (s.zones.day !== day && !s.zones.list.some((z) => z.run)) {
    s.zones = { day, cells: [], list: [] };
    changed = true;
  }
  // A campaign story zone replaces the daily zone of its cell (src/campaign.ts).
  const story = s.campaign?.zone;
  if (story) {
    const key = keyOf(cellOf(story));
    if (!s.zones.cells.includes(key)) s.zones.cells.push(key);
    const before = s.zones.list.length;
    s.zones.list = s.zones.list.filter((x) => x.cleared || keyOf(cellOf(x)) !== key);
    if (s.zones.list.length !== before) changed = true;
  }
  if (poisReady) {
    const c = cellOf(at);
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const cell = { row: c.row + dr, col: c.col + dc };
        const key = keyOf(cell);
        if (s.zones.cells.includes(key)) continue;
        s.zones.cells.push(key);
        const z = generateCell(s, cell, pois);
        if (z) s.zones.list.push(z);
        changed = true;
      }
    }
  }
  const revealed: Zone[] = [];
  for (const z of s.zones.list) {
    if (!z.found && distance(at, z) <= ZONE_RULES.revealDist) {
      z.found = true;
      revealed.push(z);
      changed = true;
    }
  }
  return { changed, revealed };
}

/** Debug helper: reveals all generated daily zones in the explored area. */
export function revealAllZones(s: GameState): void {
  for (const z of s.zones.list) z.found = true;
}

export function zoneTheme(z: Zone): ZoneTheme {
  return ZONE_THEME_BY_KEY[z.theme] ?? ZONE_THEMES[0];
}

/** Enemies for a wave (0-based). Waves get bigger; the last one is the boss. */
export function zoneWave(s: GameState, z: Zone, wave: number): EnemySpec[] {
  const t = zoneTheme(z);
  const lvl = s.player.level;
  const at = (bonus: number) => Math.max(1, Math.min(MAX_LEVEL, lvl + bonus + pick([-1, 0, 0, 0, 1])));
  const size = Math.min(3, 1 + s.companions.length + (lvl >= 5 ? 1 : 0));
  const pool = enemiesForLevel(lvl, t.enemies);
  if (wave < ZONE_RULES.waves - 1) {
    return Array.from({ length: size }, () => ({ id: pick(pool), level: at(0) }));
  }
  const boss: EnemySpec = { id: zoneBossFor(t, lvl), level: lvl };
  const escorts = Array.from({ length: size - 1 }, () => ({ id: pick(pool), level: at(0) }));
  return [boss, ...escorts];
}

/** The unique boss guarding this theme at this level (one per theme and level band; overlaps pick either). */
export function zoneBossFor(t: ZoneTheme, level: number): string {
  const band = enemiesForLevel(level, ZONE_BOSS_IDS);
  const fitting = band.filter((id) => ENEMIES[id].themes?.includes(t.key));
  return pick(fitting.length ? fitting : band);
}

/** True if any daily, story, or tutorial zone has a run in progress (DES-41). */
export function isZoneRunning(s: GameState): boolean {
  if (s.campaign?.zone?.run) return true;
  if (s.tutorial?.zone?.run) return true;
  return s.zones.list.some((z) => z.run === true);
}

/** Marks a zone run as started (DES-41). */
export function startZoneRun(z: Zone): void {
  z.run = true;
  z.wave = 0;
}

/** Ends the current run without clearing: progress resets and the zone needs a while to fill up again (DES-41). */
export function abandonZone(s: GameState, z: Zone, now = Date.now()): void {
  z.run = false;
  z.wave = 0;
  setCooldown(s, `zone:${z.id}`, z.tutorial ? 60_000 : ZONE_RULES.retryMs, now);
}

/**
 * On startup, closes every non-cleared zone with `run` true or `wave > 0` (DES-41).
 * If any zone was closed and someone in the party is standing, brings party members at 0 Dignity up to 1.
 */
export function closeInterruptedZones(s: GameState, now = Date.now()): boolean {
  let closed = false;
  const check = (z: Zone | null | undefined) => {
    if (z && !z.cleared && (z.run || z.wave > 0)) {
      abandonZone(s, z, now);
      closed = true;
    }
  };
  for (const z of s.zones.list) check(z);
  check(s.campaign?.zone);
  check(s.tutorial?.zone);
  if (closed && party(s).some((c) => c.cur.dignity > 0)) {
    for (const c of party(s)) {
      if (c.cur.dignity <= 0) c.cur.dignity = 1;
    }
  }
  return closed;
}

/** Opens the chest of a cleared zone: applies rewards and returns the lines to show. */
export function openChest(s: GameState): string[] {
  const lvl = s.player.level;
  const coins = income(ZONE_CHEST.coinsBase + ZONE_CHEST.coinsPerLevel * lvl + randInt(0, 10));
  const xp = ZONE_CHEST.xpPerLevel * lvl;
  const items: string[] = [];
  for (let i = 0; i < ZONE_CHEST.consumables; i++) items.push(pick(CONSUMABLE_IDS));

  s.coins += coins;
  noteCoins(s, coins);
  const loot = items.map((it) => grantItem(s, it));
  if (chance(ZONE_CHEST.equipmentChance)) loot.push(dropGear(s, 'boss', ZONE_CHEST.equipment));
  const lines = [`🎁 Chest: +${coins} coins, +${xp} XP`, loot.join(', ')];
  for (const c of party(s)) if (c.cur.dignity > 0) lines.push(...gainXp(c, xp).map((m) => `⭐ ${m}`));
  if (s.player.cur.dignity > 0) lines.push(...baseShareXp(s, xp));
  addLog(s, lines[0]);
  return lines;
}

export function findZone(s: GameState, id: string): Zone | undefined {
  if (s.campaign?.zone?.id === id) return s.campaign.zone;
  if (s.tutorial?.zone?.id === id) return s.tutorial.zone;
  return s.zones.list.find((z) => z.id === id);
}
