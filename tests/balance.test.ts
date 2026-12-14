import { it } from 'vitest';
import { act, alive, current, rollEncounter, startBattle, stepAuto } from '../src/combat';
import { canAfford } from '../src/combat';
import { autoSpend, gainXp, maxStats, unlockedAbilities, xpToNext, createCharacter } from '../src/character';
import { CLASS_IDS } from '../src/data/classes';
import { newGame } from '../src/state';
import { zoneWave } from '../src/zones';
import { ZONE_THEMES } from '../src/data/zones';
import type { GameState, Zone } from '../src/types';
import type { Battle } from '../src/combat';

function fight(b: Battle, s: GameState) {
  let g = 0;
  while (b.phase !== 'over' && g++ < 500) {
    if (b.phase === 'auto') { stepAuto(b, s); continue; }
    const a = current(b)!; const t = b.enemies.find(alive)!; const ch = a.char!;
    const ab = unlockedAbilities(ch).slice().reverse().find((id) => canAfford(ch, id) && ['vlookup','hornBlast','leftOnRead','perMyLastEmail', 'unexpectedItem', 'skipQueue', 'cartRam', 'wellActually', 'wallOfText','roadRage','replyAll'].includes(id));
    if (ab) act(b, s, { type: 'ability', id: ab, target: t.key }); else act(b, s, { type: 'attack', target: t.key });
  }
}

function run(level: number, hostile: boolean, comps: number) {
  const out: string[] = [];
  for (const cls of CLASS_IDS) {
    let wins = 0, lost = 0, xp = 0; const N = 300;
    for (let i = 0; i < N; i++) {
      const s = newGame('T', cls);
      let need = 0; for (let l = 1; l < level; l++) need += xpToNext(l);
      gainXp(s.player, need);
      autoSpend(s.player);
      for (let c = 0; c < comps; c++) s.companions.push(createCharacter('C', CLASS_IDS[(c + 1) % CLASS_IDS.length], level));
      if (!hostile) {
        const b = startBattle(s, rollEncounter(s));
        fight(b, s);
        if (b.outcome === 'win') { wins++; xp += b.rewards!.xp; }
      } else {
        // full zone run: 3 waves back to back, no rest
        const theme = ZONE_THEMES[i % ZONE_THEMES.length];
        const z: Zone = { id: 'z', name: 'Z', theme: theme.key, lat: 0, lon: 0, found: true, wave: 0, cleared: false };
        let ok = true;
        for (let w = 0; w < 3 && ok; w++) {
          const b = startBattle(s, zoneWave(s, z, w), { hostile: true, zone: { id: 'z', wave: w, waves: 3 } });
          fight(b, s);
          ok = b.outcome === 'win';
          if (ok) xp += b.rewards!.xp;
        }
        if (ok) wins++;
      }
      lost += 1 - s.player.cur.dignity / maxStats(s.player).dignity;
    }
    out.push(`${cls} win ${(wins / N * 100).toFixed(0)}% lost ${(lost / N * 100).toFixed(0)}% xp ${(xp / Math.max(1, wins)).toFixed(0)}`);
  }
  console.log(`L${level} ${hostile ? 'ZONE RUN (3 waves)' : 'normal'} comps=${comps}\n  ` + out.join('\n  '));
}

it('balance report', () => {
  run(1, false, 0); run(1, true, 0); run(2, true, 0); run(3, false, 0); run(3, true, 0); run(3, true, 1); run(5, false, 2); run(5, true, 2); run(8, true, 2);
});
