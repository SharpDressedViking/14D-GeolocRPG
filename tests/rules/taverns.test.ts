import { describe, expect, it } from 'vitest';
import { cost } from '../../src/data/economy';
import { canDrinkTapWater, rest, restTiers } from '../../src/rest';
import { newGame } from '../../src/state';
import { makeQuest, rollQuestBonus, turnInQuests } from '../../src/quests';
import { fakePois } from '../../src/pois';
import { REST_MENU_ODDS } from '../../src/data/places';

describe('tavern variety', () => {
  it('menus are fixed per place and vary in size (1-3 options, cheapest first)', () => {
    const sizes: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
    const N = 4000;
    for (let i = 0; i < N; i++) {
      const id = `node/${i}`;
      const a = restTiers('Pub', id);
      expect(restTiers('Pub', id)).toEqual(a);
      expect(a.length).toBeGreaterThanOrEqual(1);
      const order = ['quick', 'mid', 'full'];
      expect(a.map((t) => order.indexOf(t.id))).toEqual([...a.map((t) => order.indexOf(t.id))].sort());
      sizes[a.length]++;
    }
    for (const o of REST_MENU_ODDS) expect(sizes[o.size] / N).toBeCloseTo(o.p, 1);
  });

  it('tap water and rest use the place menu', () => {
    const s = newGame('T', 'bard');
    let id = '';
    for (let i = 0; !id; i++) if (restTiers('Pub', `n${i}`).map((t) => t.id).join() === 'full') id = `n${i}`;
    s.coins = cost(5); // enough for a Half Pint elsewhere, not for the full rest
    expect(rest(s, 'Pub', 'quick', id)).toBe(false);
    expect(canDrinkTapWater(s, 'Pub', id)).toBe(true);
    expect(canDrinkTapWater(s, 'Pub')).toBe(false);
  });
});

describe('quest bonus rewards', () => {
  it('are rare', () => {
    let gear = 0, comp = 0;
    const N = 20000;
    for (let i = 0; i < N; i++) {
      const b = rollQuestBonus(3);
      if (b?.kind === 'gear') { gear++; expect(['standard', 'brand', 'limited', 'numbered']).toContain(b.gear.rarity); }
      if (b?.kind === 'companion') comp++;
    }
    expect(gear / N).toBeGreaterThan(0.04);
    expect(gear / N).toBeLessThan(0.08);
    expect(comp / N).toBeGreaterThan(0.01);
    expect(comp / N).toBeLessThan(0.03);
  });

  it('hand-in grants gear, a companion, or a finder\'s fee when the party is full', () => {
    const s = newGame('T', 'rogue');
    const pois = fakePois({ lat: 45.0, lon: 9.0 });
    const q = () => { const x = makeQuest('bounty', pois[0], pois, 1)!; x.done = true; return x; };
    const g = q();
    g.bonus = { kind: 'gear', gear: rollQuestBonusGear() };
    s.quests.push(g);
    turnInQuests(s);
    expect(s.gear).toHaveLength(1);
    for (let i = 0; i < 3; i++) {
      const c = q();
      c.bonus = { kind: 'companion', name: `Pal ${i}`, classId: 'cleric' };
      s.quests.push(c);
    }
    const coins = s.coins;
    const msgs = turnInQuests(s);
    expect(s.companions.map((c) => c.name)).toEqual(['Pal 0', 'Pal 1']);
    expect(s.companions[0].level).toBeLessThanOrEqual(s.player.level);
    expect(msgs.some((m) => m.includes("finder's fee"))).toBe(true);
    expect(s.coins).toBeGreaterThan(coins);
  });
});

function rollQuestBonusGear() {
  for (;;) { const b = rollQuestBonus(1); if (b?.kind === 'gear') return b.gear; }
}
