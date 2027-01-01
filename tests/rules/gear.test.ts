import { describe, expect, it } from 'vitest';
import { attackPower, createCharacter, gearAttack, critChance, effAttrs, maxStats } from '../../src/character';
import { ARMORER_ODDS, DROP_ODDS, GEAR_BAG_MAX } from '../../src/data/gear';
import { affixValue, armorerGear, charAffix, grantGear, grantItem, makeGear, rollCascade, seededRng } from '../../src/gear';
import { exportText, readSave } from '../../src/saves';

function deserialize(text: string) {
  const res = readSave(text);
  if (res.outcome !== 'ok') throw new Error(`readSave failed: ${res.outcome}`);
  return res.state;
}
const serialize = (s: Parameters<typeof exportText>[0]) => exportText(s, null);
import { newGame } from '../../src/state';

describe('equipment rarity', () => {
  it('rarest-first roll keeps the target odds (35/55/10)', () => {
    const rng = seededRng('odds');
    const table = ARMORER_ODDS.map((o) => ({ value: o.rarity, p: o.p }));
    const n = 100000;
    const count: Record<string, number> = {};
    for (let i = 0; i < n; i++) {
      const r = rollCascade(table, rng);
      count[r] = (count[r] ?? 0) + 1;
    }
    expect(count.brand / n).toBeCloseTo(0.1, 1);
    expect(count.standard / n).toBeCloseTo(0.55, 1);
    expect(count.knockoff / n).toBeCloseTo(0.35, 1);
  });

  it('drop tables: overworld never Numbered, boss never Knock-off', () => {
    const rng = seededRng('drops');
    const roll = (k: keyof typeof DROP_ODDS) => rollCascade(DROP_ODDS[k].map((o) => ({ value: o.rarity, p: o.p })), rng);
    const n = 200000;
    const ow: Record<string, number> = {};
    const bo: Record<string, number> = {};
    for (let i = 0; i < n; i++) {
      const a = roll('overworld'); ow[a] = (ow[a] ?? 0) + 1;
      const b = roll('boss'); bo[b] = (bo[b] ?? 0) + 1;
    }
    expect(ow.numbered).toBeUndefined();
    expect(bo.knockoff).toBeUndefined();
    expect(ow.standard / n).toBeCloseTo(0.6, 1);
    expect(bo.brand / n).toBeCloseTo(0.25, 1);
    expect(bo.limited / n).toBeCloseTo(0.05, 1);
  });

  it('armorer stock is stable for a seed, no Brand Name below level 5', () => {
    expect(armorerGear('shop1day', 'newspaper', 7)).toEqual(armorerGear('shop1day', 'newspaper', 7));
    for (let i = 0; i < 300; i++) expect(armorerGear(`s${i}`, 'trolley', 4).rarity).not.toBe('brand');
    const brand = Array.from({ length: 300 }, (_, i) => armorerGear(`s${i}`, 'trolley', 10)).filter((g) => g.rarity === 'brand');
    expect(brand.length).toBeGreaterThan(0);
    for (const g of brand) expect(g.affixes).toHaveLength(1);
  });

  it('suffix strength follows the drop level; duplicates add up', () => {
    expect(affixValue('sharp', 1)).toBe(3);
    expect(affixValue('sharp', 33)).toBe(10);
    const c = createCharacter('T', 'barbarian');
    c.weapon = makeGear('newspaper', 'numbered', 33, ['sharp', 'sharp', 'lucky']);
    expect(charAffix(c, 'sharp')).toBe(20);
    const base = critChance({ ...c, weapon: null });
    expect(critChance(c)).toBeCloseTo(base + 0.06, 5);
    c.accessory = makeGear('gymHoodie', 'brand', 1, ['bold']);
    expect(effAttrs(c).audacity).toBe(c.attrs.audacity + 2 + 1);
    c.accessory = makeGear('gymHoodie', 'brand', 1, ['proud']);
    expect(maxStats(c).dignity).toBeGreaterThan(maxStats({ ...c, accessory: null }).dignity);
  });

  it('menu attack counts % suffixes', () => {
    const c = createCharacter('T', 'barbarian');
    c.weapon = makeGear('newspaper', 'numbered', 20, ['sharp', 'sharp', 'sharp']);
    expect(gearAttack(c)).toBe(Math.round(attackPower(c) * 1.21));
    c.weapon = makeGear('newspaper');
    expect(gearAttack(c)).toBe(attackPower(c));
  });

  it('knock-offs are weaker', () => {
    const c = createCharacter('T', 'barbarian');
    c.weapon = makeGear('newspaper');
    const std = attackPower(c);
    c.weapon = makeGear('newspaper', 'knockoff');
    expect(attackPower(c)).toBeLessThan(std);
    c.accessory = makeGear('gymHoodie', 'knockoff');
    expect(effAttrs(c).audacity).toBe(c.attrs.audacity + 1);
  });

  it('full bag sells new drops on the spot; consumables still stack', () => {
    const s = newGame('T', 'bard');
    for (let i = 0; i < GEAR_BAG_MAX; i++) grantGear(s, makeGear('newspaper'));
    const coins = s.coins;
    expect(grantItem(s, 'trolley')).toContain('bag full');
    expect(s.gear).toHaveLength(GEAR_BAG_MAX);
    expect(s.coins).toBeGreaterThan(coins);
    grantItem(s, 'espresso');
    expect(s.inventory.espresso).toBe(3);
  });

  it('old saves: equipment ids become Standard pieces', () => {
    const s = newGame('T', 'rogue') as any;
    s.version = 6;
    delete s.gear;
    s.player.weapon = 'trolley';
    s.player.accessory = 'lottery';
    s.inventory = { espresso: 1, newspaper: 2, highlighter: 1 };
    const m = deserialize(serialize(s));
    expect(m.player.weapon).toMatchObject({ base: 'trolley', rarity: 'standard', affixes: [] });
    expect(m.player.accessory?.base).toBe('lottery');
    expect(m.inventory).toEqual({ espresso: 1 });
    expect(m.gear.map((g) => g.base).sort()).toEqual(['highlighter', 'newspaper', 'newspaper']);
  });
});
