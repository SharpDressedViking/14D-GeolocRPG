/** Game journal: lifetime numbers for the 📖 Journal screen. Only counts, never used for balance. */
import type { GameState } from './types';

export interface Journal {
  /** When tracking started (character creation, or the update that added the journal). */
  since: number;
  /** Metres walked for real (GPS). Debug moves are not counted. */
  metres: number;
  /** Local days with at least some real walking, and the best of them. */
  days: number;
  lastDay: string;
  bestDay: number;
  fightsWon: number;
  fightsLost: number;
  fled: number;
  /** Enemies defeated, by enemy id. */
  defeated: Record<string, number>;
  bosses: number;
  zonesCleared: number;
  questsDone: number;
  coinsEarned: number;
  finds: number;
  /** Distinct places entered (ids). */
  places: string[];
}

const MAX_PLACES = 3000;

export function newJournal(now = Date.now()): Journal {
  return {
    since: now, metres: 0, days: 0, lastDay: '', bestDay: 0,
    fightsWon: 0, fightsLost: 0, fled: 0, defeated: {}, bosses: 0,
    zonesCleared: 0, questsDone: 0, coinsEarned: 0, finds: 0, places: [],
  };
}

/** Older saves: start from what the save already knows (lifetime distance), the rest counts from now. */
export function migrateJournal(data: Partial<Journal> | undefined, walkTotal: number): Journal {
  if (!data) return { ...newJournal(), metres: walkTotal };
  const j = { ...newJournal(), ...data };
  j.defeated = { ...(data.defeated ?? {}) };
  j.places = [...(data.places ?? [])];
  return j;
}

export function noteWalk(s: GameState, metres: number, day: string, today: number): void {
  const j = s.journal;
  j.metres += metres;
  if (j.lastDay !== day) {
    j.lastDay = day;
    j.days++;
  }
  j.bestDay = Math.max(j.bestDay, today);
}

export function noteCoins(s: GameState, n: number): void {
  if (n > 0) s.journal.coinsEarned += n;
}

export function noteBattle(s: GameState, outcome: 'win' | 'lose' | 'fled', defeated: string[] = [], boss = false): void {
  const j = s.journal;
  if (outcome === 'win') {
    j.fightsWon++;
    for (const id of defeated) j.defeated[id] = (j.defeated[id] ?? 0) + 1;
    if (boss) j.bosses++;
  } else if (outcome === 'lose') j.fightsLost++;
  else j.fled++;
}

export function notePlace(s: GameState, id: string): void {
  const p = s.journal.places;
  if (p.includes(id)) return;
  p.push(id);
  if (p.length > MAX_PLACES) p.splice(0, p.length - MAX_PLACES);
}

export function noteZoneCleared(s: GameState): void {
  s.journal.zonesCleared++;
}

export function noteQuestDone(s: GameState): void {
  s.journal.questsDone++;
}

export function noteFind(s: GameState): void {
  s.journal.finds++;
}

export function enemiesDefeated(s: GameState): number {
  return Object.values(s.journal.defeated).reduce((a, b) => a + b, 0);
}
