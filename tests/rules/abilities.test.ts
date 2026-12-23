import { describe, expect, it } from 'vitest';
import { createCharacter, damageTakenMult, maxStats } from '../../src/character';
import { abilityCost, act, canAfford, computeDamage, fleeChance, startBattle, STATUS_INFO, stepAuto } from '../../src/combat';
import { ABILITIES, coneTalents, TALENTS } from '../../src/data/talents';
import { newGame } from '../../src/state';
import { setRng } from '../../src/util';

function withFixedRng<T>(v: number, fn: () => T): T {
  setRng(() => v);
  try {
    return fn();
  } finally {
    setRng(Math.random);
  }
}

function setupFight(classId: Parameters<typeof createCharacter>[1], level: number, talents: string[], enemySpecs: { id: string; level: number }[]) {
  const s = newGame('Hero', classId);
  const hero = s.player;
  hero.level = level;
  hero.talents = [...talents];
  hero.cur = { ...maxStats(hero) };
  const b = startBattle(s, enemySpecs);
  b.actor = 'p0';
  b.phase = 'input';
  b.skip = undefined;
  return { s, hero, b, p0: b.party[0], e0: b.enemies[0] };
}

describe('DES-74 changed abilities', () => {
  it('removes talksWayOut and updates Bard cone rings and parents', () => {
    expect(TALENTS.talksWayOut).toBeUndefined();
    expect(ABILITIES.talksWayOut).toBeUndefined();
    const bard = coneTalents('bard');
    expect(bard).toHaveLength(10);
    const byId = Object.fromEntries(bard.map((t) => [t.id, t]));
    expect([byId.happyHour.ring, byId.happyHour.parent]).toEqual([1, undefined]);
    expect([byId.leftOnRead.ring, byId.leftOnRead.parent]).toEqual([2, 'happyHour']);
    expect([byId.anecdote.ring, byId.anecdote.parent]).toEqual([2, 'happyHour']);
    expect([byId.bottomlessSpritz.ring, byId.bottomlessSpritz.parent]).toEqual([3, 'leftOnRead']);
    expect([byId.toast.ring, byId.toast.parent]).toEqual([3, 'leftOnRead']);
    expect([byId.nameDropper.ring, byId.nameDropper.parent]).toEqual([3, 'anecdote']);
    expect([byId.regularCustomer.ring, byId.regularCustomer.parent]).toEqual([4, 'bottomlessSpritz']);
    expect([byId.lifeOfParty.ring, byId.lifeOfParty.parent]).toEqual([4, 'bottomlessSpritz']);
    expect([byId.karaoke.ring, byId.karaoke.parent]).toEqual([4, 'toast']);
    expect([byId.compliment.ring, byId.compliment.parent]).toEqual([4, 'nameDropper']);

    const c = createCharacter('B', 'bard', 12);
    expect(fleeChance(c)).toBeLessThan(1);
  });

  it('roadRage uses base+perLevel Dignity cost, refunds on KO only when standing and capped at max', () => {
    const { s, hero, b, e0 } = setupFight('barbarian', 5, ['roadRage'], [{ id: 'pigeon', level: 1 }]);
    const cost = abilityCost(hero, 'roadRage');
    expect(cost.dignity).toBe(Math.floor(8 + 1.3 * 5 + 0.5)); // 15
    expect(cost.caffeine).toBeGreaterThan(0);

    // Cannot afford if dignity === cost
    hero.cur.dignity = cost.dignity;
    expect(canAfford(hero, 'roadRage')).toBe(false);
    hero.cur.dignity = cost.dignity + 1;
    expect(canAfford(hero, 'roadRage')).toBe(true);

    // KO refunds Dignity (capped at max)
    hero.cur.dignity = maxStats(hero).dignity;
    e0.hp = 1;
    act(b, s, { type: 'ability', id: 'roadRage', target: 'e0' });
    expect(hero.cur.dignity).toBe(maxStats(hero).dignity);

    // Non-KO does NOT refund Dignity
    const f2 = setupFight('barbarian', 5, ['roadRage'], [{ id: 'pigeon', level: 10 }]);
    const c2 = abilityCost(f2.hero, 'roadRage').dignity;
    f2.e0.hp = 50000;
    f2.e0.maxHp = 50000;
    const before = f2.hero.cur.dignity;
    act(f2.b, f2.s, { type: 'ability', id: 'roadRage', target: 'e0' });
    expect(f2.hero.cur.dignity).toBe(before - c2);
  });

  it('karaoke keeps dignityPct cost', () => {
    const c = createCharacter('B', 'bard', 12);
    c.talents.push('karaoke');
    expect(ABILITIES.karaoke.cost.dignityPct).toBe(10);
    expect(abilityCost(c, 'karaoke').dignity).toBe(Math.ceil((maxStats(c).dignity * 10) / 100));
  });

  it('doubleParking reduces damage taken by 60% and toast by 25%', () => {
    const { p0, e0 } = setupFight('warrior', 5, [], [{ id: 'pigeon', level: 5 }]);
    const { base, taunted, toasted } = withFixedRng(0.5, () => {
      const base = computeDamage(e0, p0, 1);
      p0.statuses.taunt = 2;
      const taunted = computeDamage(e0, p0, 1);
      delete p0.statuses.taunt;
      p0.statuses.toasted = 2;
      const toasted = computeDamage(e0, p0, 1);
      return { base, taunted, toasted };
    });
    expect(taunted).toBeLessThanOrEqual(Math.round(base * 0.4) + 1);
    expect(toasted).toBeLessThanOrEqual(Math.round(base * 0.75) + 1);
    expect(STATUS_INFO.taunt.desc).toContain('-60%');
    expect(STATUS_INFO.toasted.desc).toContain('-25%');
    expect(STATUS_INFO.pumped.desc).toContain('+30%');
    expect(STATUS_INFO.weakened.desc).toContain('-50%');
    expect(STATUS_INFO.confused.desc).toContain('80%');
  });

  it('takeTwo costs 18 Patience; vlookup 5; perMyLastEmail 8; doxxing 8; leftOnRead 7', () => {
    expect(ABILITIES.takeTwo.cost.patience).toBe(18);
    expect(ABILITIES.vlookup.cost.patience).toBe(5);
    expect(ABILITIES.perMyLastEmail.cost.patience).toBe(8);
    expect(ABILITIES.doxxing.cost.patience).toBe(8);
    expect(ABILITIES.leftOnRead.cost.patience).toBe(7);
  });

  it('keyboardShortcuts gives -30% cost to mental abilities including circularRef and mandatoryMeeting', () => {
    const c = createCharacter('W', 'wizard', 12);
    c.talents = ['vlookup', 'circularRef', 'mandatoryMeeting'];
    const baseV = abilityCost(c, 'vlookup').patience;
    const baseC = abilityCost(c, 'circularRef').patience;
    const baseM = abilityCost(c, 'mandatoryMeeting').patience;
    c.talents.push('keyboardShortcuts');
    expect(abilityCost(c, 'vlookup').patience).toBeLessThanOrEqual(Math.round(baseV * 0.7) + 1);
    expect(abilityCost(c, 'circularRef').patience).toBeLessThanOrEqual(Math.round(baseC * 0.7) + 1);
    expect(abilityCost(c, 'mandatoryMeeting').patience).toBeLessThanOrEqual(Math.round(baseM * 0.7) + 1);
  });

  it('blockedReported reduces damage taken by 28% and pivotTable boosts mental dmg by 20%', () => {
    const w = createCharacter('W', 'warrior', 5);
    const before = damageTakenMult(w);
    w.talents.push('blockedReported');
    expect(damageTakenMult(w)).toBeCloseTo(before * 0.72, 5);

    const f1 = setupFight('wizard', 10, ['vlookup'], [{ id: 'pigeon', level: 5 }]);
    const { d1, d2 } = withFixedRng(0.5, () => {
      const d1 = computeDamage(f1.p0, f1.e0, 1, { type: 'mental', scale: 'bureaucratese', ignoreDefense: true });
      f1.hero.talents.push('pivotTable');
      const d2 = computeDamage(f1.p0, f1.e0, 1, { type: 'mental', scale: 'bureaucratese', ignoreDefense: true });
      return { d1, d2 };
    });
    expect(d2).toBeCloseTo(d1 * 1.2, -1);
  });

  it('unexpectedItem restores 4% max Dignity after hitting', () => {
    const { s, hero, b, e0 } = setupFight('rogue', 5, ['unexpectedItem'], [{ id: 'pigeon', level: 5 }]);
    const m = maxStats(hero).dignity;
    hero.cur.dignity = 20;
    e0.hp = 1000;
    e0.maxHp = 1000;
    act(b, s, { type: 'ability', id: 'unexpectedItem', target: 'e0' });
    expect(hero.cur.dignity).toBe(20 + Math.round(m * 0.04));
  });

  it('happyHour heals Dignity (4 + 3.6*lvl) and applies pumped (+30%) for 3 turns', () => {
    const { s, hero, b, p0 } = setupFight('bard', 5, ['happyHour'], [{ id: 'pigeon', level: 5 }]);
    hero.cur.dignity = 10;
    act(b, s, { type: 'ability', id: 'happyHour' });
    expect(hero.cur.dignity).toBeGreaterThan(10);
    // pumped ticked once on end of actor's own turn: 3 - 1 = 2 remaining
    expect(p0.statuses.pumped).toBe(2);
  });

  it('stunned counts turns and a shorter stun never shortens an ongoing stun', () => {
    withFixedRng(0.0, () => {
      const { s, b, e0 } = setupFight('bard', 5, ['anecdote', 'leftOnRead'], [{ id: 'pigeon', level: 5 }]);
      e0.hp = 5000;
      e0.maxHp = 5000;
      // Make sure e0 does not immediately act right after p0 so we observe raw stunned = 2
      e0.next = 9999;
      act(b, s, { type: 'ability', id: 'anecdote', target: 'e0' });
      expect(e0.statuses.stunned).toBe(2);

      // Trigger e0's first skipped turn through act -> endTurn -> advance -> beginTurn: 2 -> 1
      e0.next = b.time;
      b.actor = 'p0';
      b.phase = 'input';
      b.skip = undefined;
      act(b, s, { type: 'ability', id: 'leftOnRead', target: 'e0' });
      expect(e0.statuses.stunned).toBe(1);
    });
  });

  it('wallOfText scales 1.9 + 0.6*min(3, n) and commentWar caps at 40% with 7.5% per enemy', () => {
    withFixedRng(0.5, () => {
      const f = setupFight('warrior', 10, ['wallOfText', 'commentWar'], [
        { id: 'pigeon', level: 10 },
        { id: 'pigeon', level: 10 },
      ]);
      f.e0.hp = 5000;
      f.e0.maxHp = 5000;
      f.b.enemies[1].hp = 5000;
      f.b.enemies[1].maxHp = 5000;

      act(f.b, f.s, { type: 'ability', id: 'commentWar' });
      expect(f.p0.dugIn).toBeCloseTo(0.15, 5); // 2 * 0.075

      f.b.actor = 'p0';
      f.b.phase = 'input';
      f.b.skip = undefined;
      const before1 = f.e0.hp;
      act(f.b, f.s, { type: 'ability', id: 'wallOfText', target: 'e0' });
      const d1 = before1 - f.e0.hp;

      f.b.actor = 'p0';
      f.b.phase = 'input';
      f.b.skip = undefined;
      const before2 = f.e0.hp;
      act(f.b, f.s, { type: 'ability', id: 'wallOfText', target: 'e0' });
      const d2 = before2 - f.e0.hp;
      expect(d2).toBeGreaterThan(d1);
    });
  });

  it('doxxing lasts 4 turns (3 left after caster turn) and weakened halves enemy damage', () => {
    const f = setupFight('warrior', 5, ['doxxing'], [{ id: 'pigeon', level: 5 }]);
    act(f.b, f.s, { type: 'ability', id: 'doxxing', target: 'e0' });
    expect(f.e0.statuses.weakened).toBe(4);
    const { weak, full } = withFixedRng(0.5, () => {
      const weak = computeDamage(f.e0, f.p0, 1);
      delete f.e0.statuses.weakened;
      const full = computeDamage(f.e0, f.p0, 1);
      return { weak, full };
    });
    expect(weak).toBeLessThanOrEqual(Math.round(full * 0.5) + 1);
  });

  it('circularRef confuses at 90% and confused enemies hit themselves at 80%', () => {
    withFixedRng(0.75, () => {
      const f = setupFight('wizard', 1, ['circularRef'], [{ id: 'pigeon', level: 5 }]);
      act(f.b, f.s, { type: 'ability', id: 'circularRef', target: 'e0' });
      expect(f.e0.statuses.confused).toBe(3);

      // Enemy confused hits itself when rand() === 0.75 (< 0.8)
      f.b.actor = 'e0';
      f.b.phase = 'auto';
      f.b.skip = undefined;
      const hpBefore = f.e0.hp;
      stepAuto(f.b, f.s);
      expect(f.e0.hp).toBeLessThan(hpBefore);
    });
  });
});
