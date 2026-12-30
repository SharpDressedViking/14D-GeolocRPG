import { describe, expect, it } from 'vitest';
import { attackPower, createCharacter, damageTakenMult, maxStats, scaleMult } from '../../src/character';
import { STAT_PIVOT } from '../../src/data/stats';
import { abilityCost, act, canAfford, computeDamage, fleeChance, startBattle, STATUS_INFO, stepAuto } from '../../src/combat';
import { CLASSES } from '../../src/data/classes';
import { ENEMIES } from '../../src/data/enemies';
import { ITEMS } from '../../src/data/items';
import { ABILITIES, coneTalents, TALENTS } from '../../src/data/talents';
import { makeGear } from '../../src/gear';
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

function setupFight(
  classId: Parameters<typeof createCharacter>[1],
  level: number,
  talents: string[],
  enemySpecs: { id: string; level: number }[],
) {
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

function resetHeroTurn(b: ReturnType<typeof startBattle>) {
  b.actor = 'p0';
  b.phase = 'input';
  b.skip = undefined;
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

  it('roadRage costs 15 Caffeine + round(8 + 1.3*lvl) Dignity, deals 3.3x damage, refunds on KO only when standing and capped at max', () => {
    withFixedRng(0.99, () => {
      const { s, hero, b, p0, e0 } = setupFight('barbarian', 5, ['roadRage'], [{ id: 'pigeon', level: 5 }]);
      const cost = abilityCost(hero, 'roadRage');
      expect(cost.caffeine).toBe(15);
      expect(cost.dignity).toBe(Math.floor(8 + 1.3 * 5 + 0.5)); // 15

      // Cannot afford if dignity === cost
      hero.cur.dignity = cost.dignity;
      expect(canAfford(hero, 'roadRage')).toBe(false);
      hero.cur.dignity = cost.dignity + 1;
      expect(canAfford(hero, 'roadRage')).toBe(true);

      // Exact 3.3x power check (Dignity cost is paid before hitting, affecting Barbarian rage)
      hero.cur.dignity = maxStats(hero).dignity - cost.dignity;
      const expectedDmg = computeDamage(p0, e0, 3.3, { scale: 'audacity', type: 'physical' });
      hero.cur.dignity = maxStats(hero).dignity;
      e0.hp = 50000;
      e0.maxHp = 50000;
      const digBefore = hero.cur.dignity;
      act(b, s, { type: 'ability', id: 'roadRage', target: 'e0' });
      expect(50000 - e0.hp).toBe(expectedDmg);
      // Non-KO does NOT refund Dignity
      expect(hero.cur.dignity).toBe(digBefore - cost.dignity);

      // KO refunds Dignity (capped at max)
      resetHeroTurn(b);
      hero.cur.dignity = maxStats(hero).dignity;
      e0.hp = 1;
      act(b, s, { type: 'ability', id: 'roadRage', target: 'e0' });
      expect(hero.cur.dignity).toBe(maxStats(hero).dignity);
    });
  });

  it('karaoke keeps dignityPct cost', () => {
    const c = createCharacter('B', 'bard', 12);
    c.talents.push('karaoke');
    expect(ABILITIES.karaoke.cost.dignityPct).toBe(10);
    expect(abilityCost(c, 'karaoke').dignity).toBe(Math.ceil((maxStats(c).dignity * 10) / 100));
  });

  it('doubleParking reduces damage taken by 60% and toast by 25% (exact both-sided checks)', () => {
    const { p0, e0 } = setupFight('warrior', 5, [], [{ id: 'pigeon', level: 30 }]);
    const { base, taunted, toasted } = withFixedRng(0.5, () => {
      const base = computeDamage(e0, p0, 1, { ignoreDefense: true });
      p0.statuses.taunt = 2;
      const taunted = computeDamage(e0, p0, 1, { ignoreDefense: true });
      delete p0.statuses.taunt;
      p0.statuses.toasted = 2;
      const toasted = computeDamage(e0, p0, 1, { ignoreDefense: true });
      return { base, taunted, toasted };
    });
    expect(Math.abs(taunted - Math.round(base * 0.4))).toBeLessThanOrEqual(1);
    expect(Math.abs(toasted - Math.round(base * 0.75))).toBeLessThanOrEqual(1);
    expect(STATUS_INFO.taunt.desc).toBe('Draws most attacks, damage taken -60%');
    expect(STATUS_INFO.toasted.desc).toBe('Damage taken -25%');
    expect(STATUS_INFO.pumped).toEqual({ name: 'Selfie Glow', icon: '🤳', desc: 'Damage dealt +20%' });
    expect(STATUS_INFO.happyHour).toEqual({ name: 'Happy Hour', icon: '🍹', desc: 'Damage dealt +30%' });
    expect(STATUS_INFO.weakened.desc).toBe('Damage dealt -50%');
    expect(STATUS_INFO.confused.desc).toBe('80% chance to hit itself');
    expect(STATUS_INFO.stunned.desc).toBe('Skips turns while active');
    expect(CLASSES.warrior.playstyle).not.toContain('Forces enemies');
  });

  it('separates happyHour (+30%) from pumped (+20%); together only +30% applies; pumped resumes when happyHour ends', () => {
    withFixedRng(0.5, () => {
      const { s, hero, b, p0, e0 } = setupFight('bard', 5, ['happyHour'], [{ id: 'pigeon', level: 5 }]);
      e0.hp = 50000;
      e0.maxHp = 50000;
      hero.attrs.audacity = 20;
      const base = computeDamage(p0, e0, 1, { ignoreDefense: true });

      p0.statuses.pumped = 2;
      expect(Math.abs(computeDamage(p0, e0, 1, { ignoreDefense: true }) - Math.round(base * 1.2))).toBeLessThanOrEqual(1);

      p0.statuses.happyHour = 3;
      const withBoth = computeDamage(p0, e0, 1, { ignoreDefense: true });
      expect(Math.abs(withBoth - Math.round(base * 1.3))).toBeLessThanOrEqual(1);
      expect(Math.abs(withBoth - Math.round(base * 1.2 * 1.3))).toBeGreaterThan(2);

      delete p0.statuses.pumped;
      expect(Math.abs(computeDamage(p0, e0, 1, { ignoreDefense: true }) - Math.round(base * 1.3))).toBeLessThanOrEqual(1);

      // With hyped (+40%), multiplies as before
      p0.statuses.hyped = 2;
      expect(Math.abs(computeDamage(p0, e0, 1, { ignoreDefense: true }) - Math.round(base * 1.3 * 1.4))).toBeLessThanOrEqual(1);
      delete p0.statuses.hyped;
      delete p0.statuses.happyHour;

      // Casting happyHour sets happyHour (not pumped) for 3 turns (2 left after caster turn)
      hero.cur.dignity = 10;
      const expectedHeal = Math.round((4 + 3.6 * 5) * scaleMult(hero, 'streetSmarts'));
      act(b, s, { type: 'ability', id: 'happyHour' });
      expect(p0.statuses.happyHour).toBe(2);
      expect(p0.statuses.pumped).toBeUndefined();
      expect(hero.cur.dignity - 10).toBe(expectedHeal);

      // Boss moves still apply pumped (not happyHour)
      const bossesWithPumped = ['Motivational Speech', 'Brand Deal', 'Pivot'];
      const found = Object.values(ENEMIES)
        .flatMap((e) => e.moves ?? [])
        .filter((m) => m.selfStatus === 'pumped')
        .map((m) => m.name);
      expect(found.sort()).toEqual(bossesWithPumped.sort());
      expect(ITEMS.selfieStick.effect).toBe('selfieHits');
    });
  });

  it('selfieStick applies pumped (+20%, 2 turns) and not happyHour', () => {
    withFixedRng(0.1, () => {
      const { s, hero, b, p0, e0 } = setupFight('rogue', 5, [], [{ id: 'pigeon', level: 5 }]);
      hero.weapon = makeGear('selfieStick');
      e0.hp = 50000;
      e0.maxHp = 50000;
      act(b, s, { type: 'attack', target: 'e0' });
      expect(p0.statuses.pumped).toBe(1);
      expect(p0.statuses.happyHour).toBeUndefined();
    });
  });

  it('tests powers and heals for rushHour, cartRam, skipQueue, clearanceSale, takeTwo, firstAidKit, groupPharmacy, sideEffects, toast, leftOnRead, compliment, vlookup, perMyLastEmail, replyAll, wellActually', () => {
    withFixedRng(0.99, () => {
      // rushHour: 1.6 to all enemies
      {
        const f = setupFight('barbarian', 5, ['rushHour'], [{ id: 'pigeon', level: 5 }, { id: 'pigeon', level: 5 }]);
        f.b.enemies.forEach((e) => { e.hp = 50000; e.maxHp = 50000; });
        const exp = computeDamage(f.p0, f.e0, 1.6, { scale: 'audacity', type: 'physical' });
        act(f.b, f.s, { type: 'ability', id: 'rushHour' });
        expect(50000 - f.b.enemies[0].hp).toBe(exp);
        expect(50000 - f.b.enemies[1].hp).toBe(exp);
      }

      // cartRam: 1.9, critBonus 0.35 (with rng 0.99, no crit)
      {
        const f = setupFight('rogue', 5, ['cartRam'], [{ id: 'pigeon', level: 5 }]);
        f.e0.hp = 50000;
        f.e0.maxHp = 50000;
        const exp = computeDamage(f.p0, f.e0, 1.9, { scale: 'reflexes', type: 'physical' });
        act(f.b, f.s, { type: 'ability', id: 'cartRam', target: 'e0' });
        expect(50000 - f.e0.hp).toBe(exp);
      }

      // skipQueue: 1.0
      {
        const f = setupFight('rogue', 5, ['skipQueue'], [{ id: 'pigeon', level: 5 }]);
        f.e0.hp = 50000;
        f.e0.maxHp = 50000;
        const exp = computeDamage(f.p0, f.e0, 1.0, { scale: 'audacity', type: 'physical' });
        act(f.b, f.s, { type: 'ability', id: 'skipQueue', target: 'e0' });
        expect(50000 - f.e0.hp).toBe(exp);
        expect(f.b.bonusTurn).toBe('p0');
      }

      // clearanceSale: 0.95 * (1 + 0.6 * missingHpShare)
      {
        const f = setupFight('rogue', 5, ['clearanceSale'], [{ id: 'pigeon', level: 5 }, { id: 'pigeon', level: 5 }]);
        f.b.enemies[0].maxHp = 50000;
        f.b.enemies[0].hp = 50000;
        f.b.enemies[1].maxHp = 50000;
        f.b.enemies[1].hp = 25000;
        const expFull = computeDamage(f.p0, f.b.enemies[0], 0.95, { scale: 'reflexes', type: 'physical' });
        const expHalf = computeDamage(f.p0, f.b.enemies[1], 0.95 * 1.3, { scale: 'reflexes', type: 'physical' });
        act(f.b, f.s, { type: 'ability', id: 'clearanceSale' });
        expect(50000 - f.b.enemies[0].hp).toBe(expFull);
        expect(25000 - f.b.enemies[1].hp).toBe(expHalf);
      }

      // takeTwo: heals 26 + 2.4 * lvl (with Cleric passive)
      {
        const f = setupFight('cleric', 10, ['takeTwo'], [{ id: 'pigeon', level: 5 }]);
        f.hero.cur.dignity = 10;
        const maxD = maxStats(f.hero).dignity;
        const baseHeal = Math.round((26 + 2.4 * 10) * scaleMult(f.hero, 'streetSmarts'));
        const expHeal = Math.round(baseHeal * (1 + 0.25 * (1 - 10 / maxD)));
        act(f.b, f.s, { type: 'ability', id: 'takeTwo', target: 'p0' });
        expect(f.hero.cur.dignity - 10).toBe(expHeal);
      }

      // firstAidKit: 1.15 damage + self heal (8 + 2*lvl)
      {
        const f = setupFight('cleric', 10, ['firstAidKit'], [{ id: 'pigeon', level: 5 }]);
        f.e0.hp = 50000;
        f.e0.maxHp = 50000;
        f.hero.cur.dignity = 10;
        const maxD = maxStats(f.hero).dignity;
        const expDmg = computeDamage(f.p0, f.e0, 1.15, { scale: 'streetSmarts', type: 'physical' });
        const expHeal = Math.round(Math.round((8 + 2 * 10) * scaleMult(f.hero, 'streetSmarts')) * (1 + 0.25 * (1 - 10 / maxD)));
        act(f.b, f.s, { type: 'ability', id: 'firstAidKit', target: 'e0' });
        expect(50000 - f.e0.hp).toBe(expDmg);
        expect(f.hero.cur.dignity - 10).toBe(expHeal);
      }

      // groupPharmacy: heals 50 + 1.5 * lvl
      {
        const f = setupFight('cleric', 10, ['groupPharmacy'], [{ id: 'pigeon', level: 5 }]);
        f.hero.cur.dignity = 10;
        const maxD = maxStats(f.hero).dignity;
        const expHeal = Math.round(Math.round((50 + 1.5 * 10) * scaleMult(f.hero, 'streetSmarts')) * (1 + 0.25 * (1 - 10 / maxD)));
        act(f.b, f.s, { type: 'ability', id: 'groupPharmacy' });
        expect(f.hero.cur.dignity - 10).toBe(expHeal);
      }

      // sideEffects: poison = max(1, round(power * 0.5 * streetSmarts))
      {
        const f = setupFight('cleric', 10, ['sideEffects'], [{ id: 'pigeon', level: 5 }]);
        f.hero.attrs.streetSmarts = 10;
        const expPoison = Math.max(1, Math.round(attackPower(f.hero) * 0.5 * scaleMult(f.hero, 'streetSmarts')));
        act(f.b, f.s, { type: 'ability', id: 'sideEffects', target: 'e0' });
        expect(f.e0.poison).toBe(expPoison);
        expect(f.e0.statuses.poisoned).toBe(3);
        expect(f.e0.statuses.exhaustion).toBe(3);
      }

      // toast: heals 8 + 4 * lvl and applies toasted (-25%)
      {
        const f = setupFight('bard', 10, ['toast'], [{ id: 'pigeon', level: 5 }]);
        f.hero.cur.dignity = 10;
        const expHeal = Math.round((8 + 4 * 10) * scaleMult(f.hero, 'streetSmarts'));
        act(f.b, f.s, { type: 'ability', id: 'toast' });
        expect(f.hero.cur.dignity - 10).toBe(expHeal);
        expect(f.p0.statuses.toasted).toBe(2);
      }

      // leftOnRead: 2.0 mental smallTalk, cost 7 Patience
      {
        const f = setupFight('bard', 10, ['leftOnRead'], [{ id: 'pigeon', level: 5 }]);
        f.e0.hp = 50000;
        f.e0.maxHp = 50000;
        const exp = computeDamage(f.p0, f.e0, 2, { scale: 'smallTalk', type: 'mental' });
        act(f.b, f.s, { type: 'ability', id: 'leftOnRead', target: 'e0' });
        expect(50000 - f.e0.hp).toBe(exp);
      }

      // compliment: 3.0 mental smallTalk + exposed 3 turns
      {
        const f = setupFight('bard', 10, ['compliment'], [{ id: 'pigeon', level: 5 }]);
        f.e0.hp = 50000;
        f.e0.maxHp = 50000;
        const exp = computeDamage(f.p0, f.e0, 3, { scale: 'smallTalk', type: 'mental' });
        act(f.b, f.s, { type: 'ability', id: 'compliment', target: 'e0' });
        expect(50000 - f.e0.hp).toBe(exp);
        expect(f.e0.statuses.exposed).toBe(3);
      }

      // vlookup: 2.0 ignoreDefense mental bureaucratese + exposed 2 turns
      {
        const f = setupFight('wizard', 10, ['vlookup'], [{ id: 'pigeon', level: 5 }]);
        f.e0.hp = 50000;
        f.e0.maxHp = 50000;
        const exp = computeDamage(f.p0, f.e0, 2, { scale: 'bureaucratese', type: 'mental', ignoreDefense: true });
        act(f.b, f.s, { type: 'ability', id: 'vlookup', target: 'e0' });
        expect(50000 - f.e0.hp).toBe(exp);
        expect(f.e0.statuses.exposed).toBe(2);
      }

      // perMyLastEmail: 1.6 mental bureaucratese + weakened 3 turns
      {
        const f = setupFight('wizard', 10, ['perMyLastEmail'], [{ id: 'pigeon', level: 5 }]);
        f.e0.hp = 50000;
        f.e0.maxHp = 50000;
        const exp = computeDamage(f.p0, f.e0, 1.6, { scale: 'bureaucratese', type: 'mental' });
        act(f.b, f.s, { type: 'ability', id: 'perMyLastEmail', target: 'e0' });
        expect(50000 - f.e0.hp).toBe(exp);
        expect(f.e0.statuses.weakened).toBe(3);
      }

      // replyAll: 1.3 mental bureaucratese to all enemies
      {
        const f = setupFight('wizard', 10, ['replyAll'], [{ id: 'pigeon', level: 5 }, { id: 'pigeon', level: 5 }]);
        f.b.enemies.forEach((e) => { e.hp = 50000; e.maxHp = 50000; });
        const exp = computeDamage(f.p0, f.e0, 1.3, { scale: 'bureaucratese', type: 'mental' });
        act(f.b, f.s, { type: 'ability', id: 'replyAll' });
        expect(50000 - f.b.enemies[0].hp).toBe(exp);
        expect(50000 - f.b.enemies[1].hp).toBe(exp);
      }

      // wellActually: 1.5 mental thickSkin + spotlight
      {
        const f = setupFight('warrior', 10, ['wellActually'], [{ id: 'pigeon', level: 5 }]);
        f.e0.hp = 50000;
        f.e0.maxHp = 50000;
        const exp = computeDamage(f.p0, f.e0, 1.5, { scale: 'thickSkin', type: 'mental' });
        act(f.b, f.s, { type: 'ability', id: 'wellActually', target: 'e0' });
        expect(50000 - f.e0.hp).toBe(exp);
        expect(f.p0.statuses.spotlight).toBe(1);
      }
    });
  });

  it('anecdote deals 0.8x damage, stuns normal enemies for 2 turns at 50% (+socialBonus), and bosses for 1 turn', () => {
    const f = setupFight('bard', 1, ['anecdote'], [{ id: 'pigeon', level: 5 }]);
    f.hero.attrs.smallTalk = STAT_PIVOT; // socialBonus = 0
    f.hero.attrs.streetSmarts = 1; // low crit
    f.e0.hp = 50000;
    f.e0.maxHp = 50000;
    f.e0.next = 9999;

    // Chance fail at rng = 0.55 (would pass if mutated to 0.8!)
    withFixedRng(0.55, () => {
      const exp = computeDamage(f.p0, f.e0, 0.8, { scale: 'smallTalk', type: 'mental' });
      act(f.b, f.s, { type: 'ability', id: 'anecdote', target: 'e0' });
      expect(50000 - f.e0.hp).toBe(exp);
      expect(f.e0.statuses.stunned).toBeUndefined();
    });

    // Chance hit at rng = 0.4 -> 2 turns on normal enemy
    withFixedRng(0.4, () => {
      resetHeroTurn(f.b);
      act(f.b, f.s, { type: 'ability', id: 'anecdote', target: 'e0' });
      expect(f.e0.statuses.stunned).toBe(2);
    });

    // Boss gets 1 turn only (not 2)
    withFixedRng(0.0, () => {
      const fb = setupFight('bard', 1, ['anecdote'], [{ id: 'committeeChair', level: 10 }]);
      fb.hero.attrs.smallTalk = STAT_PIVOT;
      fb.e0.hp = 50000;
      fb.e0.maxHp = 50000;
      fb.e0.next = 9999;
      act(fb.b, fb.s, { type: 'ability', id: 'anecdote', target: 'e0' });
      expect(fb.e0.statuses.stunned).toBe(1);
    });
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

  it('stunned counts turns and a shorter stun never shortens an ongoing stun', () => {
    withFixedRng(0.0, () => {
      const { s, b, e0 } = setupFight('bard', 5, ['anecdote', 'towTruck'], [{ id: 'pigeon', level: 5 }]);
      e0.hp = 50000;
      e0.maxHp = 50000;
      e0.next = 9999;

      // Apply 2-turn stun
      act(b, s, { type: 'ability', id: 'anecdote', target: 'e0' });
      expect(e0.statuses.stunned).toBe(2);

      // Apply 1-turn stun (towTruck) while enemy still has 2 turns left -> MUST remain 2!
      resetHeroTurn(b);
      act(b, s, { type: 'ability', id: 'towTruck', target: 'e0' });
      expect(e0.statuses.stunned).toBe(2);

      // Now let e0 take a skipped turn: 2 -> 1
      e0.next = b.time;
      resetHeroTurn(b);
      b.party[0].next = b.time + 100;
      act(b, s, { type: 'ability', id: 'towTruck', target: 'e0' });
      expect(e0.statuses.stunned).toBe(1);
    });
  });

  it('wallOfText scales 1.9 + 0.6*min(3, n) capped at 3 repeats; commentWar gives 7.5% per enemy capped at 40%', () => {
    withFixedRng(0.99, () => {
      const f = setupFight('warrior', 10, ['wallOfText', 'commentWar'], [
        { id: 'pigeon', level: 10 },
        { id: 'pigeon', level: 10 },
        { id: 'pigeon', level: 10 },
        { id: 'pigeon', level: 10 },
        { id: 'pigeon', level: 10 },
        { id: 'pigeon', level: 10 },
      ]);
      f.b.enemies.forEach((e) => { e.hp = 50000; e.maxHp = 50000; });

      // 6 enemies * 7.5% = 45% -> capped at 40%
      act(f.b, f.s, { type: 'ability', id: 'commentWar' });
      expect(f.p0.dugIn).toBe(0.4);

      const damages: number[] = [];
      for (let i = 0; i < 5; i++) {
        resetHeroTurn(f.b);
        const before = f.e0.hp;
        act(f.b, f.s, { type: 'ability', id: 'wallOfText', target: 'e0' });
        damages.push(before - f.e0.hp);
      }
      const exp = [0, 1, 2, 3, 3].map((n) => computeDamage(f.p0, f.e0, 1.9 + 0.6 * n, { scale: 'bureaucratese', type: 'mental' }));
      expect(damages).toEqual(exp);
    });
  });

  it('doxxing lasts 4 turns and weakened halves enemy damage (exact)', () => {
    const f = setupFight('warrior', 5, ['doxxing'], [{ id: 'pigeon', level: 30 }]);
    act(f.b, f.s, { type: 'ability', id: 'doxxing', target: 'e0' });
    expect(f.e0.statuses.weakened).toBe(4);
    const { weak, full } = withFixedRng(0.5, () => {
      const weak = computeDamage(f.e0, f.p0, 1, { ignoreDefense: true });
      delete f.e0.statuses.weakened;
      const full = computeDamage(f.e0, f.p0, 1, { ignoreDefense: true });
      return { weak, full };
    });
    expect(Math.abs(weak - Math.round(full * 0.5))).toBeLessThanOrEqual(1);
  });

  it('circularRef confuses at 90% and confused enemies hit themselves at 80%', () => {
    withFixedRng(0.75, () => {
      const f = setupFight('wizard', 1, ['circularRef'], [{ id: 'pigeon', level: 5 }]);
      act(f.b, f.s, { type: 'ability', id: 'circularRef', target: 'e0' });
      expect(f.e0.statuses.confused).toBe(3);

      f.b.actor = 'e0';
      f.b.phase = 'auto';
      f.b.skip = undefined;
      const hpBefore = f.e0.hp;
      stepAuto(f.b, f.s);
      expect(f.e0.hp).toBeLessThan(hpBefore);
    });
  });

  it('preserves out-of-table abilities identically to 6cc7eca', () => {
    // hornBlast: 1.3
    withFixedRng(0.99, () => {
      const f = setupFight('barbarian', 5, ['hornBlast'], [{ id: 'pigeon', level: 5 }]);
      f.e0.hp = 50000;
      f.e0.maxHp = 50000;
      const exp = computeDamage(f.p0, f.e0, 1.3, { scale: 'audacity', type: 'physical' });
      act(f.b, f.s, { type: 'ability', id: 'hornBlast', target: 'e0' });
      expect(50000 - f.e0.hp).toBe(exp);
    });

    // towTruck: 0.8 + 80% stun (fails at rng = 0.85, hits at 0.75)
    {
      const f = setupFight('barbarian', 1, ['towTruck'], [{ id: 'pigeon', level: 5 }]);
      f.hero.attrs.smallTalk = STAT_PIVOT;
      f.e0.hp = 50000;
      f.e0.maxHp = 50000;
      f.e0.next = 9999;
      withFixedRng(0.85, () => {
        act(f.b, f.s, { type: 'ability', id: 'towTruck', target: 'e0' });
        expect(f.e0.statuses.stunned).toBeUndefined();
      });
      withFixedRng(0.75, () => {
        resetHeroTurn(f.b);
        act(f.b, f.s, { type: 'ability', id: 'towTruck', target: 'e0' });
        expect(f.e0.statuses.stunned).toBe(1);
      });
    }

    // source: 0.6 mental bureaucratese
    withFixedRng(0.99, () => {
      const f = setupFight('warrior', 10, ['source'], [{ id: 'pigeon', level: 5 }]);
      f.e0.hp = 50000;
      f.e0.maxHp = 50000;
      const exp = computeDamage(f.p0, f.e0, 0.6, { scale: 'bureaucratese', type: 'mental' });
      act(f.b, f.s, { type: 'ability', id: 'source', target: 'e0' });
      expect(50000 - f.e0.hp).toBe(exp);
    });

    // handSanitizer: cost 8 Patience
    expect(ABILITIES.handSanitizer.cost.patience).toBe(8);

    // mandatoryMeeting: boss base 0.7 minus boss stun penalty 0.2 = 0.5 (fails at 0.55, hits at 0.45)
    {
      const f = setupFight('wizard', 1, ['mandatoryMeeting'], [{ id: 'committeeChair', level: 10 }]);
      f.hero.attrs.smallTalk = STAT_PIVOT;
      f.e0.next = 9999;
      withFixedRng(0.55, () => {
        act(f.b, f.s, { type: 'ability', id: 'mandatoryMeeting' });
        expect(f.e0.statuses.stunned).toBeUndefined();
      });
      withFixedRng(0.45, () => {
        resetHeroTurn(f.b);
        act(f.b, f.s, { type: 'ability', id: 'mandatoryMeeting' });
        expect(f.e0.statuses.stunned).toBe(1);
      });
    }

    // leadedFuel: +10% physical damage
    withFixedRng(0.5, () => {
      const f = setupFight('barbarian', 10, [], [{ id: 'pigeon', level: 5 }]);
      f.hero.attrs.audacity = 20;
      const base = computeDamage(f.p0, f.e0, 1, { type: 'physical', ignoreDefense: true });
      f.hero.talents.push('leadedFuel');
      expect(Math.abs(computeDamage(f.p0, f.e0, 1, { type: 'physical', ignoreDefense: true }) - Math.round(base * 1.1))).toBeLessThanOrEqual(1);
    });

    // ratiod: reflects 15% of damage taken as mental damage
    withFixedRng(0.99, () => {
      const f = setupFight('warrior', 10, ['ratiod'], [{ id: 'pigeon', level: 20 }]);
      f.e0.hp = 50000;
      f.e0.maxHp = 50000;
      const heroBefore = f.hero.cur.dignity;
      f.b.actor = 'e0';
      f.b.phase = 'auto';
      f.b.skip = undefined;
      stepAuto(f.b, f.s);
      const dmgTaken = heroBefore - f.hero.cur.dignity;
      expect(dmgTaken).toBeGreaterThan(0);
      expect(50000 - f.e0.hp).toBe(Math.round(dmgTaken * 0.15));
    });
  });
});
