import { autoSpend } from './build';
import { clampToMax, ensureProgress } from './character';
import type { Battle } from './combat';
import { ACTS } from './data/campaign';
import { CLASS_IDS } from './data/classes';
import { ENEMIES } from './data/enemies';
import { AFFIXES, RARITY_ORDER } from './data/gear';
import { ITEMS } from './data/items';
import { PLACES } from './data/places';
import { ABILITIES, TALENTS } from './data/talents';
import { UNIQUES } from './data/uniques';
import { ZONE_THEME_BY_KEY } from './data/zones';
import { migrateGear } from './gear';
import { newTutorial } from './guide';
import { migrateJournal } from './journal';
import { restoreBattle, toSavedBattle } from './savedBattle';
import { MIN_SAVE_VERSION, newCampaign, newGame, party, SAVE_VERSION } from './state';
import * as storage from './storage';
import type { Character, GameState, Gear, Poi, Quest } from './types';

const SAVE_KEY = 'urbanrpg.save';
const SAVE_OLD_KEY = 'urbanrpg.save.old';
const COPY_DAY_PREFIX = 'urbanrpg.copy.day.';
const COPY_BEFORE_MIGRATION = 'urbanrpg.copy.before.migration';
const COPY_BEFORE_IMPORT = 'urbanrpg.copy.before.import';
const COPY_BEFORE_NEWGAME = 'urbanrpg.copy.before.newgame';
const COPY_UNREADABLE_PREFIX = 'urbanrpg.copy.unreadable.';

const MAX_SAVE_BYTES = 5 * 1024 * 1024;
const MAX_DAY_COPIES = 3;
const MAX_PLAYER_LEVEL = 33;

const CLASS_SET = new Set<string>(CLASS_IDS);
const RARITY_SET = new Set<string>(RARITY_ORDER);
const QUEST_KINDS = new Set<string>(['delivery', 'pestControl', 'zoneClearing', 'errands', 'bounty', 'patrol']);
const DANGEROUS_KEYS = new Set<string>(['__proto__', 'constructor', 'prototype']);
const CACHE_CLEAR_ORDER = ['urbanrpg.roads.v1', 'urbanrpg.poiStory.v1', 'urbanrpg.poiCache.v5'];

export type CopyReason = 'day' | 'migration' | 'import' | 'newgame' | 'unreadable' | 'external';

export interface CopyHero {
  name: string;
  classId: string;
  level: number;
}

export interface CopyEnvelope {
  format: 1;
  reason: CopyReason;
  seq: number;
  savedAt: number;
  day: string;
  build: string;
  hero: CopyHero | null;
  text: string;
}

export interface CopyInfo {
  key: string;
  reason: CopyReason;
  day: string;
  savedAt: number;
  hero: CopyHero | null;
}

export type ReadSaveResult =
  | { outcome: 'ok'; state: GameState; battleDropped: boolean; droppedSpawnId: string | null }
  | { outcome: 'newer' | 'outdated' | 'unreadable' };

export type LoadCurrentResult = ReadSaveResult | { outcome: 'none' };

let currentBuild = 'dev';
let saveLocked = false;
let migrationCopyPending = false;
let unreadableCopyFailed = false;

const textEncoder = new TextEncoder();

function byteLength(str: string): number {
  if (str.length > MAX_SAVE_BYTES) return str.length;
  return textEncoder.encode(str).length;
}

function localDay(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function stripDangerousKeys<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripDangerousKeys(item)) as unknown as T;
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      if (DANGEROUS_KEYS.has(key)) continue;
      out[key] = stripDangerousKeys(value[key]);
    }
    return out as T;
  }
  return value;
}

function isValidCoord(v: unknown): v is { lat: number; lon: number } {
  if (!isPlainObject(v)) return false;
  const lat = v.lat;
  const lon = v.lon;
  return (
    typeof lat === 'number' && Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
    typeof lon === 'number' && Number.isFinite(lon) && lon >= -180 && lon <= 180
  );
}

function isValidGear(g: unknown): g is Gear {
  if (!isPlainObject(g)) return false;
  if (typeof g.uid !== 'string' || !g.uid) return false;
  if (typeof g.base !== 'string' || !hasOwn(ITEMS, g.base)) return false;
  const itemKind = ITEMS[g.base].kind;
  if (itemKind !== 'weapon' && itemKind !== 'accessory') return false;
  if (typeof g.rarity !== 'string' || !RARITY_SET.has(g.rarity)) return false;
  if (typeof g.ilvl !== 'number' || !Number.isFinite(g.ilvl)) return false;
  if (!Array.isArray(g.affixes)) return false;
  for (const a of g.affixes) {
    if (typeof a !== 'string' || !hasOwn(AFFIXES, a)) return false;
  }
  return true;
}

function isValidPoi(p: unknown): p is Poi {
  if (!isPlainObject(p)) return false;
  if (typeof p.type !== 'string' || !hasOwn(PLACES, p.type)) return false;
  if (!isValidCoord(p)) return false;
  return true;
}

function isValidQuest(q: unknown): q is Quest {
  if (!isPlainObject(q)) return false;
  if (typeof q.id !== 'string' || !q.id) return false;
  if (typeof q.kind !== 'string' || !QUEST_KINDS.has(q.kind)) return false;
  if (q.enemyId !== undefined && (typeof q.enemyId !== 'string' || !hasOwn(ENEMIES, q.enemyId))) return false;
  if (q.placeType !== undefined && (typeof q.placeType !== 'string' || !hasOwn(PLACES, q.placeType))) return false;
  if (q.pickupPoi !== undefined && !isValidPoi(q.pickupPoi)) return false;
  if (q.dropPoi !== undefined && !isValidPoi(q.dropPoi)) return false;
  if (q.zonePoi !== undefined && !isValidPoi(q.zonePoi)) return false;
  if (q.bonus !== undefined && isPlainObject(q.bonus)) {
    if (q.bonus.kind === 'gear' && !isValidGear(q.bonus.gear)) return false;
    if (q.bonus.kind === 'companion' && (typeof q.bonus.classId !== 'string' || !CLASS_SET.has(q.bonus.classId))) {
      return false;
    }
  }
  return true;
}

function isValidCharacterBase(c: unknown): c is Character {
  if (!isPlainObject(c)) return false;
  if (typeof c.id !== 'string' || !c.id) return false;
  if (typeof c.name !== 'string') return false;
  if (typeof c.classId !== 'string' || !CLASS_SET.has(c.classId)) return false;
  if (typeof c.level !== 'number' || !Number.isInteger(c.level) || c.level < 1 || c.level > MAX_PLAYER_LEVEL) {
    return false;
  }
  if (!isPlainObject(c.cur)) return false;
  if (
    typeof c.cur.dignity !== 'number' || !Number.isFinite(c.cur.dignity) ||
    typeof c.cur.caffeine !== 'number' || !Number.isFinite(c.cur.caffeine) ||
    typeof c.cur.patience !== 'number' || !Number.isFinite(c.cur.patience)
  ) {
    return false;
  }
  return true;
}

function isKnownTalent(id: unknown): boolean {
  return typeof id === 'string' && (hasOwn(TALENTS, id) || hasOwn(ABILITIES, id));
}

function stripUnknownTalents(c: Character): void {
  if (!Array.isArray(c.talents)) return;
  const filtered = c.talents.filter(isKnownTalent);
  if (filtered.length !== c.talents.length) c.talents = filtered;
}

function parseEnvelope(raw: string): CopyEnvelope | null {
  try {
    const obj = JSON.parse(raw);
    if (
      isPlainObject(obj) &&
      obj.format === 1 &&
      typeof obj.reason === 'string' &&
      typeof obj.seq === 'number' &&
      typeof obj.savedAt === 'number' &&
      typeof obj.day === 'string' &&
      typeof obj.build === 'string' &&
      typeof obj.text === 'string'
    ) {
      return obj as unknown as CopyEnvelope;
    }
  } catch {
    /* ignore */
  }
  return null;
}

function extractHero(rawText: string): CopyHero | null {
  try {
    const obj = JSON.parse(rawText);
    if (!isPlainObject(obj) || !isPlainObject(obj.player)) return null;
    const p = obj.player;
    if (typeof p.name !== 'string' || typeof p.classId !== 'string' || typeof p.level !== 'number') return null;
    return { name: p.name, classId: p.classId, level: p.level };
  } catch {
    return null;
  }
}

function extractSavedDay(rawText: string, fallbackMs: number): string {
  try {
    const obj = JSON.parse(rawText);
    if (isPlainObject(obj) && typeof obj.savedAt === 'number' && Number.isFinite(obj.savedAt)) {
      return localDay(obj.savedAt);
    }
  } catch {
    /* ignore */
  }
  return localDay(fallbackMs);
}

function allCopyKeys(): string[] {
  return storage.keys().filter((k) => k.startsWith('urbanrpg.copy.'));
}

function dayCopyEntries(): { key: string; seq: number }[] {
  const out: { key: string; seq: number }[] = [];
  for (const key of storage.keys()) {
    if (!key.startsWith(COPY_DAY_PREFIX)) continue;
    const raw = storage.get(key);
    const env = raw ? parseEnvelope(raw) : null;
    out.push({ key, seq: env ? env.seq : 0 });
  }
  out.sort((a, b) => a.seq - b.seq || a.key.localeCompare(b.key));
  return out;
}

function nextSeq(): number {
  let max = 0;
  for (const key of allCopyKeys()) {
    const raw = storage.get(key);
    const env = raw ? parseEnvelope(raw) : null;
    if (env && Number.isFinite(env.seq) && env.seq > max) max = env.seq;
  }
  return max + 1;
}

function pruneDayCopies(): void {
  const entries = dayCopyEntries();
  while (entries.length > MAX_DAY_COPIES) {
    const oldest = entries.shift()!;
    storage.remove(oldest.key);
  }
}

function freeSpaceAndRetry(tryWrite: () => boolean): boolean {
  if (tryWrite()) return true;
  for (const key of CACHE_CLEAR_ORDER) {
    if (storage.get(key) !== null) {
      storage.remove(key);
      if (tryWrite()) return true;
    }
  }
  const days = dayCopyEntries();
  while (days.length > 1) {
    const oldest = days.shift()!;
    storage.remove(oldest.key);
    if (tryWrite()) return true;
  }
  return false;
}

function writeVerifiedCopy(key: string, reason: CopyReason, rawText: string, now = Date.now(), dayOverride?: string): boolean {
  const env: CopyEnvelope = {
    format: 1,
    reason,
    seq: nextSeq(),
    savedAt: now,
    day: dayOverride ?? extractSavedDay(rawText, now),
    build: currentBuild,
    hero: extractHero(rawText),
    text: rawText,
  };
  const serialized = JSON.stringify(env);

  const attempt = (): boolean => {
    if (!storage.set(key, serialized)) return false;
    const readBack = storage.get(key);
    if (!readBack) return false;
    const parsed = parseEnvelope(readBack);
    return parsed !== null && parsed.text === rawText;
  };

  if (attempt()) return true;
  return freeSpaceAndRetry(attempt);
}

function writeRawSave(serialized: string): boolean {
  return freeSpaceAndRetry(() => storage.set(SAVE_KEY, serialized));
}

function ensureDailyCopy(now: number): void {
  const existing = storage.get(SAVE_KEY);
  if (!existing) return;
  let savedAt: number | null = null;
  try {
    const parsed = JSON.parse(existing);
    if (isPlainObject(parsed) && typeof parsed.savedAt === 'number' && Number.isFinite(parsed.savedAt)) {
      savedAt = parsed.savedAt;
    }
  } catch {
    return;
  }
  if (savedAt === null) return;
  const savedDay = localDay(savedAt);
  const today = localDay(now);
  if (savedDay === today) return;
  const key = `${COPY_DAY_PREFIX}${savedDay}`;
  if (writeVerifiedCopy(key, 'day', existing, now, savedDay)) {
    pruneDayCopies();
  }
}

function hasUnreadableCopyWithText(rawText: string): boolean {
  for (const key of storage.keys()) {
    if (!key.startsWith(COPY_UNREADABLE_PREFIX)) continue;
    const raw = storage.get(key);
    const env = raw ? parseEnvelope(raw) : null;
    if (env && env.text === rawText) return true;
  }
  return false;
}

function migrateData(data: Record<string, any>, now: number): { state: GameState; fromVersion: number } {
  const v = data.version as number;
  if (v < 7) {
    // v7: equipment pieces with rarity. Old item ids become Standard pieces (equipped and in the bag).
    migrateGear(data);
  }
  // v3: 6 stats; v4: talents. Older characters get their class start, own root talent and unspent points;
  // only companions missing stats or talents (v2/v3) auto-spend on conversion (DES-11).
  ensureProgress(data.player);
  if (v < SAVE_VERSION) stripUnknownTalents(data.player);
  for (const c of data.companions ?? []) {
    const old = !c.attrs || !c.talents;
    ensureProgress(c);
    if (old) autoSpend(c);
    if (v < SAVE_VERSION) stripUnknownTalents(c);
  }
  for (const o of Object.values(data.tavernOffers ?? {}) as any[]) {
    for (const c of o.companions ?? []) {
      const old = !c.attrs || !c.talents;
      ensureProgress(c);
      if (old) autoSpend(c);
      if (v < SAVE_VERSION) stripUnknownTalents(c);
    }
  }
  const base = newGame(data.player.name ?? 'Hero', data.player.classId ?? 'bard');
  const s: GameState = { ...base, ...data, version: SAVE_VERSION };
  s.settings = { ...base.settings, ...(data.settings ?? {}) };
  // v10: Night is the default map style; saves still on the old default (Parchment) switch once.
  if (v < 10 && s.settings.mapStyle === 'parchment') s.settings.mapStyle = 'night';
  s.walk = { ...base.walk, ...(data.walk ?? {}) };
  // v9: campaign and companions waiting at the Base.
  s.campaign = { ...newCampaign(), ...(data.campaign ?? {}) };
  s.reserve = Array.isArray(data.reserve) ? data.reserve : [];
  // Saves from before the guided tutorial skip it.
  s.tutorial = data.tutorial ? { ...newTutorial(), ...data.tutorial } : newTutorial(true);
  for (const c of s.reserve) {
    ensureProgress(c);
    if (v < SAVE_VERSION) stripUnknownTalents(c);
  }
  // v6: journal. Older saves keep their lifetime distance, the other counts start now.
  s.journal = migrateJournal(data.journal, s.walk.total);
  // Saves from before the tips: skip the welcome, the rest still shows when it first matters.
  if (!Array.isArray(data.tips)) s.tips = ['welcome'];
  // v11: savedAt and battle (DES-11).
  s.savedAt = typeof data.savedAt === 'number' && Number.isFinite(data.savedAt) ? data.savedAt : now;
  s.battle = data.battle !== undefined ? data.battle : null;
  for (const c of party(s)) clampToMax(c);
  return { state: s, fromVersion: v };
}

function sanitizeInventory(s: GameState): void {
  if (isPlainObject(s.inventory)) {
    const cleanInv: Record<string, number> = {};
    for (const [id, qty] of Object.entries(s.inventory)) {
      if (hasOwn(ITEMS, id) && typeof qty === 'number' && Number.isInteger(qty) && qty >= 1) {
        cleanInv[id] = qty;
      }
    }
    s.inventory = cleanInv;
  } else {
    s.inventory = {};
  }
}

function validateAndSanitize(s: GameState, fromVersion: number): boolean {
  const checkTalentsStrict = fromVersion === SAVE_VERSION;

  const checkCharacter = (c: unknown): c is Character => {
    if (!isValidCharacterBase(c)) return false;
    if (c.unique !== undefined && (typeof c.unique !== 'string' || !hasOwn(UNIQUES, c.unique))) return false;
    if (checkTalentsStrict && Array.isArray(c.talents)) {
      for (const t of c.talents) {
        if (!isKnownTalent(t)) return false;
      }
    }
    if (c.weapon !== null && c.weapon !== undefined && !isValidGear(c.weapon)) return false;
    if (c.accessory !== null && c.accessory !== undefined && !isValidGear(c.accessory)) return false;
    return true;
  };

  // Characters & ID uniqueness (DES-3, DES-50)
  const charIds = new Set<string>();
  const allChars = [s.player, ...s.companions, ...s.reserve];
  for (const c of allChars) {
    if (!checkCharacter(c)) return false;
    if (charIds.has(c.id)) return false;
    charIds.add(c.id);
  }

  // Tavern offer companions check (DES-3: Character.id unique across the document)
  if (isPlainObject(s.tavernOffers)) {
    for (const o of Object.values(s.tavernOffers)) {
      if (!isPlainObject(o)) continue;
      if (Array.isArray(o.companions)) {
        for (const c of o.companions) {
          if (!checkCharacter(c)) return false;
          if (charIds.has(c.id)) return false;
          charIds.add(c.id);
        }
      }
      if (Array.isArray(o.quests)) {
        for (const q of o.quests) {
          if (!isValidQuest(q)) return false;
        }
      }
    }
  }

  // Gear & UID uniqueness (DES-3, DES-50)
  const gearUids = new Set<string>();
  const registerGear = (g: Gear): boolean => {
    if (!isValidGear(g)) return false;
    if (gearUids.has(g.uid)) return false;
    gearUids.add(g.uid);
    return true;
  };
  for (const g of s.gear) {
    if (!registerGear(g)) return false;
  }
  for (const c of allChars) {
    if (c.weapon && !registerGear(c.weapon)) return false;
    if (c.accessory && !registerGear(c.accessory)) return false;
  }

  // Base coords & storage (DES-50)
  if (s.base !== null) {
    if (!isPlainObject(s.base) || !isValidCoord(s.base)) return false;
    if (!Array.isArray(s.base.storage)) return false;
    for (const g of s.base.storage) {
      if (!registerGear(g)) return false;
    }
  }

  // lastPos (DES-50): invalid becomes null
  if (s.lastPos !== null && !isValidCoord(s.lastPos)) {
    s.lastPos = null;
  }

  // Quests & ID uniqueness (DES-3, DES-50)
  const questIds = new Set<string>();
  for (const q of s.quests) {
    if (!isValidQuest(q)) return false;
    if (questIds.has(q.id)) return false;
    questIds.add(q.id);
  }

  // Campaign act & step (DES-50)
  if (!isPlainObject(s.campaign)) return false;
  if (
    typeof s.campaign.act !== 'number' || !Number.isInteger(s.campaign.act) ||
    s.campaign.act < 0 || s.campaign.act > ACTS.length
  ) {
    return false;
  }
  if (s.campaign.act < ACTS.length) {
    const maxStep = ACTS[s.campaign.act].steps.length;
    if (
      typeof s.campaign.step !== 'number' || !Number.isInteger(s.campaign.step) ||
      s.campaign.step < 0 || s.campaign.step > maxStep
    ) {
      return false;
    }
  }
  if (s.campaign.place !== null && !isValidCoord(s.campaign.place)) return false;

  // Tutorial places (DES-50)
  if (isPlainObject(s.tutorial) && Array.isArray(s.tutorial.places)) {
    for (const p of s.tutorial.places) {
      if (!isValidPoi(p)) return false;
    }
  }

  // Inventory (DES-50): drop unknown items or invalid quantities
  sanitizeInventory(s);

  // Spawns (DES-50): drop invalid entries
  if (Array.isArray(s.spawns)) {
    s.spawns = s.spawns.filter((sp) => {
      if (!isPlainObject(sp) || !isValidCoord(sp)) return false;
      if (!Array.isArray(sp.enemies) || sp.enemies.length === 0) return false;
      return sp.enemies.every(
        (e) =>
          isPlainObject(e) &&
          typeof e.id === 'string' &&
          hasOwn(ENEMIES, e.id) &&
          typeof e.level === 'number' &&
          Number.isFinite(e.level),
      );
    });
  } else {
    s.spawns = [];
  }

  // Zones (DES-50): drop invalid entries
  if (isPlainObject(s.zones) && Array.isArray(s.zones.list)) {
    s.zones.list = s.zones.list.filter(
      (z) =>
        isPlainObject(z) &&
        isValidCoord(z) &&
        typeof z.theme === 'string' &&
        hasOwn(ZONE_THEME_BY_KEY, z.theme),
    );
  }

  return true;
}

function readSaveInner(text: string, allowEnvelope: boolean, now: number): { result: ReadSaveResult; fromVersion?: number } {
  try {
    if (typeof text !== 'string') return { result: { outcome: 'unreadable' } };
    if (byteLength(text) > MAX_SAVE_BYTES) return { result: { outcome: 'unreadable' } };

    const rawParsed = JSON.parse(text);
    if (!isPlainObject(rawParsed)) return { result: { outcome: 'unreadable' } };
    const data = stripDangerousKeys(rawParsed);

    // DES-6 envelope
    if (
      allowEnvelope &&
      data.format === 1 &&
      typeof data.text === 'string' &&
      typeof data.reason === 'string' &&
      !('version' in data)
    ) {
      return readSaveInner(data.text, false, now);
    }

    const v = data.version;
    if (v === undefined || v === null) return { result: { outcome: 'outdated' } };
    if (typeof v !== 'number' || !Number.isInteger(v)) return { result: { outcome: 'unreadable' } };
    if (v > SAVE_VERSION) return { result: { outcome: 'newer' } };
    if (v < MIN_SAVE_VERSION) return { result: { outcome: 'outdated' } };

    // DES-7 required top-level checks for ok
    if (!isValidCharacterBase(data.player)) return { result: { outcome: 'unreadable' } };
    if (typeof data.coins !== 'number' || !Number.isFinite(data.coins) || data.coins < 0) {
      return { result: { outcome: 'unreadable' } };
    }
    if (data.companions !== undefined && !Array.isArray(data.companions)) return { result: { outcome: 'unreadable' } };
    if (data.gear !== undefined && !Array.isArray(data.gear)) return { result: { outcome: 'unreadable' } };
    if (data.quests !== undefined && !Array.isArray(data.quests)) return { result: { outcome: 'unreadable' } };

    const { state, fromVersion } = migrateData(data, now);
    if (!validateAndSanitize(state, fromVersion)) {
      return { result: { outcome: 'unreadable' } };
    }

    const restored = restoreBattle(state.battle, state, currentBuild);
    if (restored.dropped) {
      state.battle = null;
      // DES-50: sanitize inventory after reverting to battle.before so invalid entries cannot sneak in (R2/R-4).
      sanitizeInventory(state);
    }

    return {
      result: {
        outcome: 'ok',
        state,
        battleDropped: restored.dropped,
        droppedSpawnId: restored.dropped ? (restored.spawnId ?? null) : null,
      },
      fromVersion,
    };
  } catch {
    return { result: { outcome: 'unreadable' } };
  }
}

function formatSaveText(state: GameState, battle: Battle | null, now: number): string {
  let savedBattle = null;
  if (battle !== null && !battle.zone && (battle.phase === 'input' || battle.phase === 'auto')) {
    const prevOrigin = state.battle?.origin ?? null;
    const prevBefore = state.battle?.before ?? {
      coins: state.coins,
      inventory: { ...state.inventory },
      gear: state.gear.map((g) => g.uid),
      cur: Object.fromEntries(party(state).map((c) => [c.id, { ...c.cur }])),
    };
    savedBattle = toSavedBattle(battle, prevOrigin, prevBefore, currentBuild);
  }
  return JSON.stringify({ ...state, savedAt: now, battle: savedBattle });
}

// ---------- DES-31 public contract ----------

export function init(build: string): void {
  currentBuild = build;
  saveLocked = false;
  migrationCopyPending = false;
  unreadableCopyFailed = false;
}

export function stopWriting(): void {
  saveLocked = true;
}

export function readSave(text: string): ReadSaveResult {
  return readSaveInner(text, true, Date.now()).result;
}

export function loadCurrent(): LoadCurrentResult {
  const raw = storage.get(SAVE_KEY);
  if (raw === null) return { outcome: 'none' };

  const now = Date.now();
  const { result, fromVersion } = readSaveInner(raw, true, now);

  if (result.outcome === 'outdated') {
    // R2/R-1 / DES-9: never remove urbanrpg.save if copying to save.old fails.
    if (!freeSpaceAndRetry(() => storage.set(SAVE_OLD_KEY, raw))) {
      return { outcome: 'outdated' };
    }
    storage.remove(SAVE_KEY);
    return { outcome: 'outdated' };
  }

  if (result.outcome === 'unreadable' || result.outcome === 'newer') {
    if (!hasUnreadableCopyWithText(raw)) {
      const ok = writeVerifiedCopy(`${COPY_UNREADABLE_PREFIX}${now}`, 'unreadable', raw, now);
      if (!ok) unreadableCopyFailed = true;
    }
    return result;
  }

  // DES-8: copy before migration when upgrading from an older save version.
  if (fromVersion !== undefined && fromVersion < SAVE_VERSION) {
    const ok = writeVerifiedCopy(COPY_BEFORE_MIGRATION, 'migration', raw, now);
    if (!ok) migrationCopyPending = true;
  }

  return result;
}

export function writeCurrent(state: GameState, battle: Battle | null): boolean {
  if (saveLocked || !storage.isReadable()) return false;
  const now = Date.now();

  if (migrationCopyPending) {
    const existing = storage.get(SAVE_KEY);
    if (existing !== null) {
      if (!writeVerifiedCopy(COPY_BEFORE_MIGRATION, 'migration', existing, now)) {
        return false;
      }
    }
    migrationCopyPending = false;
  }

  ensureDailyCopy(now);

  const serialized = formatSaveText(state, battle, now);
  state.savedAt = now;
  if (battle !== null && !battle.zone && (battle.phase === 'input' || battle.phase === 'auto')) {
    const prevOrigin = state.battle?.origin ?? null;
    const prevBefore = state.battle?.before ?? {
      coins: state.coins,
      inventory: { ...state.inventory },
      gear: state.gear.map((g) => g.uid),
      cur: Object.fromEntries(party(state).map((c) => [c.id, { ...c.cur }])),
    };
    state.battle = toSavedBattle(battle, prevOrigin, prevBefore, currentBuild);
  } else {
    state.battle = null;
  }

  return writeRawSave(serialized);
}

export function replaceCurrent(text: string, reason: 'import'): boolean {
  if (saveLocked || !storage.isReadable()) return false;
  if (unreadableCopyFailed) {
    // R2/R-8: retry the unreadable copy after space may have been freed.
    if (!keepUnreadable()) return false;
    unreadableCopyFailed = false;
  }
  const res = readSave(text);
  if (res.outcome !== 'ok') return false;

  const now = Date.now();
  const existing = storage.get(SAVE_KEY);
  if (existing !== null) {
    const copyKey = reason === 'import' ? COPY_BEFORE_IMPORT : COPY_BEFORE_IMPORT;
    if (!writeVerifiedCopy(copyKey, reason, existing, now)) {
      return false;
    }
  }

  res.state.savedAt = now;
  if (!writeRawSave(JSON.stringify(res.state))) {
    return false;
  }
  saveLocked = true;
  return true;
}

export function startNew(state: GameState): boolean {
  if (saveLocked || !storage.isReadable()) return false;
  if (unreadableCopyFailed) {
    // R2/R-8: retry the unreadable copy after space may have been freed.
    if (!keepUnreadable()) return false;
    unreadableCopyFailed = false;
  }
  const now = Date.now();
  state.savedAt = now;
  state.battle = null;
  if (!writeRawSave(JSON.stringify(state))) {
    return false;
  }
  return true;
}

export function clearCurrent(): boolean {
  if (saveLocked || !storage.isReadable()) return false;
  const now = Date.now();
  const existing = storage.get(SAVE_KEY);
  if (existing !== null) {
    if (!writeVerifiedCopy(COPY_BEFORE_NEWGAME, 'newgame', existing, now)) {
      return false;
    }
  }
  storage.remove(SAVE_KEY);
  saveLocked = true;
  return true;
}

export function listCopies(): CopyInfo[] {
  const out: { info: CopyInfo; seq: number }[] = [];
  for (const key of allCopyKeys()) {
    const raw = storage.get(key);
    if (!raw) continue;
    const env = parseEnvelope(raw);
    if (!env) continue;
    out.push({
      info: {
        key,
        reason: env.reason,
        day: env.day,
        savedAt: env.savedAt,
        hero: env.hero,
      },
      seq: env.seq,
    });
  }
  out.sort((a, b) => b.seq - a.seq || b.info.savedAt - a.info.savedAt);
  return out.map((e) => e.info);
}

export function readCopy(key: string): string | null {
  if (!key.startsWith('urbanrpg.copy.')) return null;
  const raw = storage.get(key);
  if (!raw) return null;
  const env = parseEnvelope(raw);
  return env ? env.text : null;
}

/** Preserves the raw `urbanrpg.save` text in a DES-9 unreadable copy without altering the save. */
export function keepUnreadable(): boolean {
  if (!storage.isReadable()) return false;
  const raw = storage.get(SAVE_KEY);
  if (raw === null) return false;
  if (hasUnreadableCopyWithText(raw)) {
    unreadableCopyFailed = false;
    return true;
  }
  const now = Date.now();
  const ok = writeVerifiedCopy(`${COPY_UNREADABLE_PREFIX}${now}`, 'unreadable', raw, now);
  unreadableCopyFailed = !ok;
  return ok;
}

/** Builds a DES-6 external copy envelope from the current `urbanrpg.save` text, or null if absent. */
export function externalCopy(): CopyEnvelope | null {
  const raw = storage.get(SAVE_KEY);
  if (raw === null) return null;
  const now = Date.now();
  return {
    format: 1,
    reason: 'external',
    seq: nextSeq(),
    savedAt: now,
    day: extractSavedDay(raw, now),
    build: currentBuild,
    hero: extractHero(raw),
    text: raw,
  };
}

/** Returns the exact JSON text that `writeCurrent` would write, without mutating state or storage. */
export function exportText(state: GameState, battle: Battle | null): string {
  return formatSaveText(state, battle, Date.now());
}
