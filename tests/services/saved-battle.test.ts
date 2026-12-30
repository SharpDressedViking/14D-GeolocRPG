import { describe, expect, it } from 'vitest';
import type { Battle } from '../../src/combat';
import { captureBefore, fromSavedBattle, restoreBattle, toSavedBattle } from '../../src/savedBattle';
import { newGame } from '../../src/state';

function makeSampleBattle(s = newGame('Aldo', 'warrior')): Battle {
  return {
    party: [
      {
        key: 'p0',
        side: 'party',
        name: s.player.name,
        icon: '⚔️',
        level: s.player.level,
        char: s.player,
        hp: 0,
        maxHp: 0,
        statuses: {},
        next: 100,
      },
    ],
    enemies: [
      {
        key: 'e0',
        side: 'enemy',
        name: 'Angry Pigeon',
        icon: '🐦',
        level: 1,
        enemyId: 'pigeon',
        hp: 20,
        maxHp: 20,
        statuses: {},
        next: 120,
      },
    ],
    actor: 'p0',
    time: 100,
    turnNo: 1,
    round: 1,
    log: ['Battle started.'],
    outcome: null,
    boss: false,
    hostile: false,
    phase: 'input',
    spawnId: 'sp1',
  };
}

describe('savedBattle (DES-2)', () => {
  it('round-trips Battle -> SavedBattle -> Battle with identical fields including all optional DES-2 fields', () => {
    const s = newGame('Aldo', 'warrior');
    const b: Battle = {
      ...makeSampleBattle(s),
      story: true,
      skip: 'p0',
      extraTurn: 'e0',
      enemyActed: true,
      bonusTurn: 'p0',
    };
    const before = captureBefore(s);
    const origin = { lat: 45.0, lon: 9.0 };

    const sb = toSavedBattle(b, origin, before, 'build-1');
    expect(sb).not.toBeNull();
    if (!sb) return;

    expect(sb.party[0].charId).toBe(s.player.id);
    expect('char' in sb.party[0]).toBe(false);
    expect(sb.before).toEqual(before);
    expect(sb.origin).toEqual(origin);

    const parsed = JSON.parse(JSON.stringify(sb));
    const back = fromSavedBattle(parsed, s);
    expect(back.actor).toBe(b.actor);
    expect(back.time).toBe(b.time);
    expect(back.turnNo).toBe(b.turnNo);
    expect(back.round).toBe(b.round);
    expect(back.log).toEqual(b.log);
    expect(back.boss).toBe(b.boss);
    expect(back.hostile).toBe(b.hostile);
    expect(back.phase).toBe(b.phase);
    expect(back.spawnId).toBe(b.spawnId);
    expect(back.story).toBe(true);
    expect(back.skip).toBe('p0');
    expect(back.extraTurn).toBe('e0');
    expect(back.enemyActed).toBe(true);
    expect(back.bonusTurn).toBe('p0');
    expect(back.party[0].char).toBe(s.player);
    expect(back.enemies).toEqual(b.enemies);
  });

  it('preserves threat (DES-81), lastWord (DES-80), happyHour (DES-74) and does not re-trigger Wizard first turn on resume', () => {
    const s = newGame('Aldo', 'wizard');
    const b = makeSampleBattle(s);
    b.party[0].threat = [{ at: 100, value: 0.5, draw: true }, { at: 90, value: 1.2 }];
    b.party[0].lastWord = 0.22;
    b.party[0].statuses = { happyHour: 2, pumped: 1 };
    b.party[0].next = 150;
    b.enemies[0].next = 100;
    b.actor = 'e0';
    const before = captureBefore(s);

    const sb = toSavedBattle(b, null, before, 'build-1')!;
    expect(sb.party[0].threat).toEqual(b.party[0].threat);
    expect(sb.party[0].lastWord).toBe(0.22);
    expect(sb.party[0].statuses).toEqual({ happyHour: 2, pumped: 1 });

    const back = fromSavedBattle(sb, s);
    expect(back.party[0].threat).toEqual(b.party[0].threat);
    expect(back.party[0].lastWord).toBe(0.22);
    expect(back.party[0].statuses).toEqual({ happyHour: 2, pumped: 1 });
    expect(back.actor).toBe('e0');
    expect(back.party[0].next).toBe(150);

    const restored = restoreBattle(sb, s, 'build-1');
    expect(restored.dropped).toBe(false);
    expect(restored.battle?.actor).toBe('e0');
    expect(restored.battle?.party[0].next).toBe(150);
  });

  it('returns null for zone battles or finished battles', () => {
    const s = newGame('Aldo', 'warrior');
    const b = makeSampleBattle(s);
    const before = captureBefore(s);
    expect(toSavedBattle({ ...b, zone: { id: 'z1', wave: 0, waves: 2 } }, null, before, 'b1')).toBeNull();
    expect(toSavedBattle({ ...b, phase: 'over' }, null, before, 'b1')).toBeNull();
  });

  it('checks every DES-2 restore condition and reverts to before when dropped', () => {
    const makeStateAndSaved = () => {
      const s = newGame('Aldo', 'warrior');
      const b = makeSampleBattle(s);
      const before = captureBefore(s);
      s.coins = 10;
      s.inventory = { espresso: 0 };
      s.gear.push({ uid: 'loot-1', base: 'broom', rarity: 'standard', ilvl: 1, affixes: [] });
      s.player.cur.dignity = 1;
      const sb = toSavedBattle(b, null, before, 'b1')!;
      return { s, before, sb };
    };

    // Valid
    {
      const { s, sb } = makeStateAndSaved();
      const res = restoreBattle(sb, s, 'b1');
      expect(res.dropped).toBe(false);
      expect(res.battle).not.toBeNull();
    }

    // Wrong build
    {
      const { s, before, sb } = makeStateAndSaved();
      const res = restoreBattle(sb, s, 'b2');
      expect(res.dropped).toBe(true);
      expect(res.battle).toBeNull();
      expect(s.coins).toBe(before.coins);
      expect(s.inventory).toEqual(before.inventory);
      expect(s.gear).toEqual([]);
      expect(s.player.cur).toEqual(before.cur[s.player.id]);
    }

    // Missing charId in party
    {
      const { s, sb } = makeStateAndSaved();
      sb.party[0].charId = 'missing-char';
      expect(restoreBattle(sb, s, 'b1').dropped).toBe(true);
    }

    // Unknown enemyId
    {
      const { s, sb } = makeStateAndSaved();
      sb.enemies[0].enemyId = 'unknownEnemy';
      expect(restoreBattle(sb, s, 'b1').dropped).toBe(true);
    }

    // Invalid actor
    {
      const { s, sb } = makeStateAndSaved();
      sb.actor = 'ghost';
      expect(restoreBattle(sb, s, 'b1').dropped).toBe(true);
    }

    // Invalid phase
    {
      const { s, sb } = makeStateAndSaved();
      (sb as any).phase = 'over';
      expect(restoreBattle(sb, s, 'b1').dropped).toBe(true);
    }

    // Non-finite number
    {
      const { s, sb } = makeStateAndSaved();
      sb.time = Number.NaN;
      expect(restoreBattle(sb, s, 'b1').dropped).toBe(true);
    }

    // Non-finite number in JSON (null or missing hp / maxHp, R2/R-5)
    {
      const { s, sb } = makeStateAndSaved();
      const nullHp = JSON.parse(JSON.stringify(sb));
      nullHp.enemies[0].hp = null;
      expect(restoreBattle(nullHp, s, 'b1').dropped).toBe(true);
    }
    {
      const { s, sb } = makeStateAndSaved();
      const missingHp = JSON.parse(JSON.stringify(sb));
      delete missingHp.enemies[0].hp;
      expect(restoreBattle(missingHp, s, 'b1').dropped).toBe(true);
    }
    {
      const { s, sb } = makeStateAndSaved();
      const nullMaxHp = JSON.parse(JSON.stringify(sb));
      nullMaxHp.enemies[0].maxHp = null;
      expect(restoreBattle(nullMaxHp, s, 'b1').dropped).toBe(true);
    }

    // Inherited property name as enemyId (R2/R-4)
    {
      const { s, sb } = makeStateAndSaved();
      sb.enemies[0].enemyId = 'toString';
      expect(restoreBattle(sb, s, 'b1').dropped).toBe(true);
    }

    // Unreadable before leaves current values intact
    {
      const { s, sb } = makeStateAndSaved();
      (sb as any).before = null;
      const res = restoreBattle(sb, s, 'b1');
      expect(res.dropped).toBe(true);
      expect(res.battle).toBeNull();
      expect(s.coins).toBe(10);
      expect(s.gear.map((g) => g.uid)).toEqual(['loot-1']);
    }
  });
});
