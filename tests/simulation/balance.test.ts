import { it } from 'vitest';
import { rollEncounter, startBattle } from '../../src/combat';
import { autoplay } from '../bot';
import { autoSpend } from '../../src/build';
import { gainXp, maxStats, xpToNext, createCharacter } from '../../src/character';
import { CLASSES, CLASS_IDS } from '../../src/data/classes';
import { newGame } from '../../src/state';
import { zoneWave } from '../../src/zones';
import { ZONE_THEMES } from '../../src/data/zones';
import type { Character, GameState, Zone } from '../../src/types';
import type { Battle } from '../../src/combat';
import { makeGear } from '../../src/gear';

function fight(b: Battle, s: GameState) {
  autoplay(b, s);
}

/** Bots get a single-stat A weapon for their best stat from Lv10 (a player would buy one). */
const WEAPON_FOR: Record<string, string> = { audacity: 'newspaper', reflexes: 'trolley', thickSkin: 'bikeChain', bureaucratese: 'orgChart', streetSmarts: 'receipt', smallTalk: 'selfieStick' };
function gearUp(c: Character) {
  if (c.level < 10) return;
  const a = CLASSES[c.classId].attrs;
  const best = (Object.keys(a) as (keyof typeof a)[]).sort((x, y) => a[y] - a[x])[0];
  c.weapon = makeGear(WEAPON_FOR[best]);
  c.cur = { ...maxStats(c) };
}

function run(level: number, hostile: boolean, comps: number) {
  const out: string[] = [];
  for (const cls of CLASS_IDS) {
    let wins = 0, lost = 0, xp = 0, plost = 0, kos = 0; const N = 200;
    for (let i = 0; i < N; i++) {
      const s = newGame('T', cls);
      let need = 0; for (let l = 1; l < level; l++) need += xpToNext(l);
      gainXp(s.player, need);
      autoSpend(s.player);
      gearUp(s.player);
      for (let c = 0; c < comps; c++) {
        const m = createCharacter('C', CLASS_IDS[(c + 1) % CLASS_IDS.length], level);
        autoSpend(m);
        gearUp(m);
        s.companions.push(m);
      }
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
      const all = [s.player, ...s.companions];
      plost += all.reduce((a, c) => a + 1 - c.cur.dignity / maxStats(c).dignity, 0) / all.length;
      kos += all.filter((c) => c.cur.dignity <= 1).length;
    }
    out.push(`${cls} win ${(wins / N * 100).toFixed(0)}% lost ${(lost / N * 100).toFixed(0)}% party ${(plost / N * 100).toFixed(0)}% KO/fight ${(kos / N).toFixed(2)} xp ${(xp / Math.max(1, wins)).toFixed(0)}`);
  }
  console.log(`L${level} ${hostile ? 'ZONE RUN (3 waves)' : 'normal'} comps=${comps}\n  ` + out.join('\n  '));
}

it('balance report', () => {
  const only = (globalThis as any).process?.env?.LEVELS?.split(',').map(Number);
  const plan: [number, boolean, number][] = [[1, false, 0], [1, true, 0], [3, false, 0], [3, true, 1], [5, false, 2], [5, true, 2], [8, true, 2], [12, false, 2], [12, true, 2], [20, false, 2], [20, true, 2], [33, false, 2], [33, true, 2]];
  for (const [l, h, c] of plan) if (!only || only.includes(l)) run(l, h, c);
}, 60_000);
