import { maxStats, RESOURCES } from './character';
import type { GameState } from './types';

/**
 * Applies a travel-stop event's effects to the player (DES-23, FR-24).
 * - Resources (dignity, caffeine, patience): percentage points of max, clamped to [0, max] ([1, max] for dignity).
 * - Coins: value * player.level without FR-28 multipliers, never below 0.
 * Returns a human-readable summary using the actual amount applied.
 */
export function applyEvent(s: GameState, effects: Partial<Record<string, number>>): string {
  const p = s.player;
  const m = maxStats(p);
  const parts: string[] = [];
  const icons: Record<string, string> = { dignity: '🎩', caffeine: '☕', patience: '🧘', coins: '🪙' };
  for (const [k, v] of Object.entries(effects)) {
    if (!v) continue;
    if (k === 'coins') {
      const before = s.coins;
      s.coins = Math.max(0, s.coins + v * p.level);
      const diff = s.coins - before;
      parts.push(`${icons.coins} ${diff >= 0 ? '+' : ''}${diff}`);
    } else if ((RESOURCES as string[]).includes(k)) {
      const r = k as keyof typeof m;
      const before = p.cur[r];
      const min = r === 'dignity' ? 1 : 0;
      p.cur[r] = Math.max(min, Math.min(m[r], Math.round(p.cur[r] + (v / 100) * m[r])));
      const diff = Math.round(p.cur[r] - before);
      parts.push(`${icons[k]} ${diff >= 0 ? '+' : ''}${diff}`);
    }
  }
  return parts.join('  ');
}
