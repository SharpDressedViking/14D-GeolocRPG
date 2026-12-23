import { it } from 'vitest';
import { rollEncounter } from '../../src/combat';
import { xpToNext, createCharacter } from '../../src/character';
import { ENEMIES } from '../../src/data/enemies';
import { newGame } from '../../src/state';

/** Average XP per won spawn fight, by level and party size; prints fights needed per level. */
it('xp pace report', () => {
  const rows: string[] = [];
  for (const comps of [0, 2]) {
    let total = 0;
    const per: string[] = [];
    for (let L = 1; L < 33; L++) {
      const s = newGame('T', 'bard');
      s.player.level = L;
      for (let c = 0; c < comps; c++) s.companions.push(createCharacter('C', 'cleric', L));
      let xp = 0;
      const N = 1000;
      for (let i = 0; i < N; i++) for (const e of rollEncounter(s)) xp += Math.round(ENEMIES[e.id].xp * (1 + 0.5 * (e.level - 1)));
      const fights = xpToNext(L) / (xp / N / Math.sqrt(1 + comps));
      total += fights;
      per.push(`L${L}:${fights.toFixed(1)}`);
    }
    rows.push(`comps=${comps} fights/level ${per.join(' ')} | 1->33 total ${total.toFixed(0)}`);
  }
  console.log(rows.join('\n'));
}, 60_000);
