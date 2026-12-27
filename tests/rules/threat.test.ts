import { describe, expect, it } from 'vitest';
import { createCharacter, maxStats } from '../../src/character';
import { act, ROUND_TIME, startBattle, STATUS_INFO, targetOdds, THREAT_ROUNDS } from '../../src/combat';
import { ABILITIES } from '../../src/data/talents';
import { newGame } from '../../src/state';

describe('DES-81 threat and target selection', () => {
  it('INV-29: with 2, 3, or 4 living members every member has odds > 0 and < 1, even while drawing aggro', () => {
    for (const size of [2, 3, 4]) {
      const s = newGame('Tank', 'warrior');
      while (s.companions.length < size - 1) {
        s.companions.push(createCharacter(`C${s.companions.length}`, 'rogue', 5));
      }
      const b = startBattle(s, [{ id: 'pigeon', level: 5 }]);
      b.party[0].statuses.taunt = 2;
      b.party[0].statuses.spotlight = 2;
      b.party[0].threat = [{ at: b.time, value: 50, draw: true }];
      const odds = targetOdds(b, 'e0');
      const vals = Object.values(odds);
      expect(vals).toHaveLength(size);
      expect(vals.reduce((a, x) => a + x, 0)).toBeCloseTo(1, 6);
      for (const v of vals) {
        expect(v).toBeGreaterThan(0);
        expect(v).toBeLessThan(1);
      }
    }
  });

  it('ignores threat entries older than THREAT_ROUNDS * ROUND_TIME', () => {
    const s = newGame('A', 'warrior');
    s.companions.push(createCharacter('B', 'warrior', 1));
    const b = startBattle(s, [{ id: 'pigeon', level: 1 }]);
    b.time = 1000;
    b.party[0].threat = [{ at: 1000 - THREAT_ROUNDS * ROUND_TIME - 1, value: 10 }];
    b.party[1].threat = [];
    const odds = targetOdds(b, 'e0');
    expect(odds.p0).toBeCloseTo(odds.p1, 5);
  });

  it('draw aggro halves others non-draw threat and sets own draw entry to 0.5', () => {
    const s = newGame('T', 'barbarian');
    s.player.talents = ['doubleParking'];
    s.companions.push(createCharacter('DPS', 'rogue', 1));
    const b = startBattle(s, [{ id: 'pigeon', level: 5 }]);
    b.party[1].threat = [
      { at: b.time, value: 2 },
      { at: b.time, value: 0.5, draw: true },
    ];
    b.party[0].threat = [{ at: b.time, value: 0.5, draw: true }];
    b.actor = 'p0';
    b.phase = 'input';
    b.skip = undefined;
    act(b, s, { type: 'ability', id: 'doubleParking' });
    expect(b.party[1].threat[0].value).toBeCloseTo(1, 5);
    expect(b.party[1].threat[1].value).toBeCloseTo(0.5, 5); // draw entry untouched
    const ownDraws = (b.party[0].threat ?? []).filter((e) => e.draw);
    expect(ownDraws).toHaveLength(1);
    expect(ownDraws[0].value).toBe(0.5);
  });

  it('damage threat uses useful damage over avg enemy maxHp; heal threat uses actual recovery', () => {
    const s = newGame('A', 'cleric');
    s.player.talents = ['takeTwo'];
    const ally = createCharacter('B', 'warrior', 1);
    s.companions.push(ally);
    const b = startBattle(s, [{ id: 'pigeon', level: 1 }, { id: 'pigeon', level: 1 }]);
    b.enemies[0].hp = 1;
    b.party[0].threat = [];
    b.actor = 'p0';
    b.phase = 'input';
    b.skip = undefined;
    act(b, s, { type: 'attack', target: 'e0' });
    const dmgThreat = b.party[0].threat!.reduce((sum, e) => sum + e.value, 0);
    const avgMax = (b.enemies[0].maxHp + b.enemies[1].maxHp) / 2;
    expect(dmgThreat).toBeCloseTo(1 / avgMax, 5);

    // Heal at full HP adds no threat
    ally.cur.dignity = maxStats(ally).dignity;
    b.party[0].threat = [];
    b.actor = 'p0';
    b.phase = 'input';
    b.skip = undefined;
    act(b, s, { type: 'ability', id: 'takeTwo', target: 'p1' });
    expect(b.party[0].threat).toHaveLength(0);
  });

  it('taunt/spotlight texts describe increased likelihood rather than forcing', () => {
    expect(STATUS_INFO.taunt.desc).toBe('Draws most attacks, damage taken -60%');
    expect(STATUS_INFO.spotlight.desc).toBe('Enemies are much more likely to attack them');
    expect(ABILITIES.doubleParking.desc.toLowerCase()).toContain('draws most enemy attacks');
    expect(ABILITIES.wellActually.desc.toLowerCase()).toContain('draws most enemy attacks');
    expect(ABILITIES.commentWar.desc.toLowerCase()).toContain('draws most enemy attacks');
  });
});
