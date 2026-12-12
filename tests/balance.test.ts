import { it } from 'vitest';
import { act, alive, current, rollEncounter, startBattle, stepAuto } from '../src/combat';
import { canAfford } from '../src/combat';
import { gainXp, maxStats, unlockedAbilities, xpToNext, createCharacter } from '../src/character';
import { CLASS_IDS } from '../src/data/classes';
import { newGame } from '../src/state';

function run(level: number, hostile: boolean, comps: number) {
  const out: string[] = [];
  for (const cls of CLASS_IDS) {
    let wins = 0, lost = 0, xp = 0; const N = 300;
    for (let i = 0; i < N; i++) {
      const s = newGame('T', cls);
      let need = 0; for (let l = 1; l < level; l++) need += xpToNext(l);
      gainXp(s.player, need);
      for (let c = 0; c < comps; c++) s.companions.push(createCharacter('C', CLASS_IDS[(c + 1) % 4], level));
      const b = startBattle(s, rollEncounter(s, hostile), { hostile });
      let g = 0;
      while (b.phase !== 'over' && g++ < 500) {
        if (b.phase === 'auto') { stepAuto(b, s); continue; }
        const a = current(b)!; const t = b.enemies.find(alive)!; const ch = a.char!;
        const ab = unlockedAbilities(ch).slice().reverse().find((id) => canAfford(ch, id) && ['vlookup','hornBlast','leftOnRead','passiveAggressive','roadRage','replyAll'].includes(id));
        if (ab) act(b, s, { type: 'ability', id: ab, target: t.key }); else act(b, s, { type: 'attack', target: t.key });
      }
      if (b.outcome === 'win') { wins++; xp += b.rewards!.xp; }
      lost += 1 - s.player.cur.dignity / maxStats(s.player).dignity;
    }
    out.push(`${cls} win ${(wins / N * 100).toFixed(0)}% lost ${(lost / N * 100).toFixed(0)}% xp ${(xp / Math.max(1, wins)).toFixed(0)}`);
  }
  console.log(`L${level} ${hostile ? 'HOSTILE' : 'normal'} comps=${comps}\n  ` + out.join('\n  '));
}

it('balance report', () => {
  run(1, false, 0); run(1, true, 0); run(3, false, 0); run(3, true, 1); run(5, false, 2); run(5, true, 2); run(8, true, 2);
});
