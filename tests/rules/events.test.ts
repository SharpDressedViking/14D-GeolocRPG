import { describe, expect, it } from 'vitest';
import { maxStats } from '../../src/character';
import { applyEvent } from '../../src/events';
import { newGame } from '../../src/state';

describe('DES-23 applyEvent', () => {
  it('applies resources as % of max with bounds (dignity min 1, others min 0)', () => {
    const s = newGame('Commuter', 'warrior');
    const m = maxStats(s.player);
    s.player.cur = { dignity: 10, caffeine: 5, patience: 10 };

    // Dignity cannot drop below 1
    const sumDrop = applyEvent(s, { dignity: -100, caffeine: -50, patience: -50 });
    expect(s.player.cur.dignity).toBe(1);
    expect(s.player.cur.caffeine).toBe(0);
    expect(s.player.cur.patience).toBe(0);
    expect(sumDrop).toContain('🎩 -9');
    expect(sumDrop).toContain('☕ -5');
    expect(sumDrop).toContain('🧘 -10');

    // Gain as percentage of max, capped at max
    const sumGain = applyEvent(s, { dignity: 20, caffeine: 200 });
    expect(s.player.cur.dignity).toBe(Math.min(m.dignity, Math.round(1 + 0.2 * m.dignity)));
    expect(s.player.cur.caffeine).toBe(m.caffeine);
    expect(sumGain).toContain(`☕ +${m.caffeine}`);
  });

  it('scales coins by player level without multipliers and clamps at zero', () => {
    const s = newGame('Commuter', 'bard');
    s.player.level = 4;
    s.coins = 10;

    // Gain: 15 * 4 = +60 (no FR-28 multiplier)
    const gain = applyEvent(s, { coins: 15 });
    expect(s.coins).toBe(70);
    expect(gain).toBe('🪙 +60');

    // Loss bigger than available: clamped to 0 and reports actual amount removed (-70)
    const loss = applyEvent(s, { coins: -20 });
    expect(s.coins).toBe(0);
    expect(loss).toBe('🪙 -70');
  });
});
