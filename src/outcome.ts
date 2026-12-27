import { completeStep, storyOnBattleWon } from './campaign';
import { guideOnBattleWon, guideOnZoneCleared } from './guide';
import { noteBattle, noteZoneCleared } from './journal';
import { onBattleWon } from './quests';
import { removeSpawn } from './spawns';
import { addLog } from './state';
import type { Battle } from './combat';
import type { GameState } from './types';
import { abandonZone, findZone, openChest } from './zones';

/**
 * Closes a finished battle synchronously (DES-39, INV-1, INV-16).
 * Called once by App immediately after `act`, `stepAuto`, or `walkAway` sets an outcome.
 * Order:
 *  1. Story fight win (`completeStep`) or zone wave win (advance wave, chest, quest/story/tutorial)
 *  2. Journal (`noteBattle`)
 *  3. Win: extermination/bounty quests, story counter (except story fights), tutorial, log lines
 *  4. Win or fled: remove enemy spawn; defeat: spawn stays
 *  5. Defeat or fled in a zone: close the run (walk-away from a daily zone marks it lost)
 */
export function settle(s: GameState, b: Battle): void {
  if (!b.outcome) return;

  // 1. Story fight win or zone wave win
  if (b.outcome === 'win') {
    if (b.story) {
      b.extra = completeStep(s);
    } else if (b.zone) {
      const z = findZone(s, b.zone.id);
      if (z) {
        z.wave = b.zone.wave + 1;
        if (z.wave >= b.zone.waves) {
          z.cleared = true;
          z.run = false;
          noteZoneCleared(s);
          b.extra = [`☠️ ${z.name} cleared!`, ...openChest(s)];
          if (z.story) b.extra.push(...completeStep(s));
          else if (z.tutorial) guideOnZoneCleared(s);
          else for (const m of onBattleWon(s, [], true)) b.extra.push(m);
          addLog(s, `Cleared ${z.story ? 'story zone' : 'Hostile Zone'}: ${z.name}.`);
        } else {
          b.extra = [`Wave ${z.wave}/${b.zone.waves} cleared. No time to rest.`];
        }
      }
    }
  }

  // 2. Journal
  noteBattle(s, b.outcome, b.rewards?.defeated, b.boss);

  // 3. Quests, story counter, tutorial (win only)
  if (b.outcome === 'win') {
    const msgs = onBattleWon(s, b.rewards?.defeated ?? []);
    for (const m of msgs) addLog(s, m);
    if (!b.story) for (const m of storyOnBattleWon(s)) addLog(s, m);
    guideOnBattleWon(s, b.spawnId);
  }

  // 4. Spawn removal (win or fled; defeat keeps it)
  if (b.spawnId && (b.outcome === 'win' || b.outcome === 'fled')) {
    removeSpawn(s, b.spawnId);
  }

  // 5. Defeat or fled in a zone closes the run
  if ((b.outcome === 'lose' || b.outcome === 'fled') && b.zone) {
    const z = findZone(s, b.zone.id);
    if (z && !z.cleared) {
      abandonZone(s, z);
      if (b.walkedAway && !z.story && !z.tutorial) z.lost = true;
    }
  }
}
