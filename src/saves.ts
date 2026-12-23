import { autoSpend, clampToMax, ensureProgress } from './character';
import { migrateGear } from './gear';
import { newTutorial } from './guide';
import { migrateJournal } from './journal';
import { MIN_SAVE_VERSION, newCampaign, newGame, party, SAVE_VERSION } from './state';
import * as storage from './storage';
import type { GameState } from './types';

const SAVE_KEY = 'urbanrpg.save';

export function serialize(s: GameState): string {
  return JSON.stringify(s);
}

export function deserialize(text: string): GameState {
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || !data.player) throw new Error('Not a valid save.');
  return migrate(data);
}

function migrate(data: any): GameState {
  const v = data.version ?? 0;
  if (v > SAVE_VERSION) throw new Error(`Save is from a newer version (${v}).`);
  if (v < MIN_SAVE_VERSION) throw new OutdatedSaveError();
  // v7: equipment pieces with rarity. Old item ids become Standard pieces (equipped and in the bag).
  migrateGear(data);
  // v3: 6 stats; v4: talents. Older characters get their class start, own root talent and unspent points;
  // companions from those saves spend theirs. Since v5 the player spends companions' points too.
  ensureProgress(data.player);
  for (const c of data.companions ?? []) {
    const old = !c.attrs || !c.talents;
    ensureProgress(c);
    if (old) autoSpend(c);
  }
  for (const o of Object.values(data.tavernOffers ?? {}) as any[]) for (const c of o.companions ?? []) { ensureProgress(c); autoSpend(c); }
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
  for (const c of s.reserve) ensureProgress(c);
  // v6: journal. Older saves keep their lifetime distance, the other counts start now.
  s.journal = migrateJournal(data.journal, s.walk.total);
  // Saves from before the tips: skip the welcome, the rest still shows when it first matters.
  if (!Array.isArray(data.tips)) s.tips = ['welcome'];
  for (const c of party(s)) clampToMax(c);
  return s;
}

/**
 * Set once the save has been wiped or replaced and the page is about to reload: the running
 * game must not write its old state back (the reload fires visibilitychange → flush).
 */
let saveLocked = false;

export function save(s: GameState): void {
  if (saveLocked) return;
  if (!storage.set(SAVE_KEY, serialize(s))) {
    console.warn('Save failed');
  }
}

export class OutdatedSaveError extends Error {
  constructor() {
    super('This save is from before the progress reset. Start a new character.');
  }
}

export function load(): GameState | null {
  const text = storage.get(SAVE_KEY);
  if (!text) return null;
  try {
    return deserialize(text);
  } catch (e) {
    if (e instanceof OutdatedSaveError) {
      // Keep a copy just in case, then start fresh.
      storage.set(`${SAVE_KEY}.old`, text);
      storage.remove(SAVE_KEY);
      return null;
    }
    console.warn('Load failed', e);
    return null;
  }
}

export function wipeSave(): void {
  saveLocked = true;
  storage.remove(SAVE_KEY);
}

/** Overwrite the save with another game (import) and stop the running one from saving over it. */
export function replaceSave(s: GameState): void {
  saveLocked = false;
  save(s);
  saveLocked = true;
}
