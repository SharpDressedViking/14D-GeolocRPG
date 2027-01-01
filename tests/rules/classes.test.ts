import { describe, expect, it } from 'vitest';
import { makeGear } from '../../src/gear';
import { autoSpend } from '../../src/build';
import { attackPower, baseShareXp, canLearn, createCharacter, gainXp, learnTalent, maxStats, spendPoint, unlockedAbilities, xpToNext } from '../../src/character';
import { ITEMS, shopStock } from '../../src/data/items';
import { CLASSES, CLASS_IDS } from '../../src/data/classes';
import { coneCost, coneTalents, TALENTS } from '../../src/data/talents';
import { STAT_IDS } from '../../src/data/stats';
import { exportText, readSave } from '../../src/saves';

function deserialize(text: string) {
  const res = readSave(text);
  if (res.outcome !== 'ok') throw new Error(`readSave failed: ${res.outcome}`);
  return res.state;
}
const serialize = (s: Parameters<typeof exportText>[0]) => exportText(s, null);
import { newGame } from '../../src/state';

describe('classes and stats', () => {
  it('has 6 classes whose starting stats form a latin square of 10/7/5/4/3/1', () => {
    expect(CLASS_IDS).toHaveLength(6);
    for (const id of CLASS_IDS) {
      expect(STAT_IDS.map((s) => CLASSES[id].attrs[s]).sort((a, b) => a - b)).toEqual([1, 3, 4, 5, 7, 10]);
      expect(coneTalents(id)).toHaveLength(10);
    }
    for (const s of STAT_IDS) {
      expect(CLASS_IDS.map((id) => CLASSES[id].attrs[s]).sort((a, b) => a - b)).toEqual([1, 3, 4, 5, 7, 10]);
    }
  });

  it('levelling gives 2 stat points; spending Thick Skin raises max and current Dignity', () => {
    const c = createCharacter('T', 'rogue');
    gainXp(c, xpToNext(1));
    expect(c.level).toBe(2);
    expect(c.statPoints).toBe(2);
    const before = maxStats(c).dignity;
    const cur = c.cur.dignity;
    expect(spendPoint(c, 'thickSkin')).toBe(true);
    expect(maxStats(c).dignity).toBe(before + 5);
    expect(c.cur.dignity).toBe(cur + 5);
    autoSpend(c);
    expect(c.statPoints).toBe(0);
    expect(spendPoint(c, 'audacity')).toBe(false);
  });

  it('migrates a version-2 save (no stats) without wiping it', () => {
    const s = newGame('Old', 'wizard');
    gainXp(s.player, xpToNext(1) + xpToNext(2));
    s.companions.push(createCharacter('C', 'cleric', 4));
    const data = JSON.parse(serialize(s));
    data.version = 2;
    for (const c of [data.player, ...data.companions]) { delete c.attrs; delete c.statPoints; delete c.talents; delete c.talentPoints; }
    const m = deserialize(JSON.stringify(data));
    expect(m.player.level).toBe(3);
    expect(m.player.attrs).toEqual(CLASSES.wizard.attrs);
    expect(m.player.statPoints).toBe(4);
    expect(m.companions[0].statPoints).toBe(0);
    expect(m.companions[0].attrs.streetSmarts).toBeGreaterThan(CLASSES.cleric.attrs.streetSmarts);
  });

  it('every cone has rings of 1/2/3/4 with the agreed active/passive split, parents one ring in', () => {
    for (const id of CLASS_IDS) {
      const cone = coneTalents(id);
      const ring = (r: number) => cone.filter((x) => x.ring === r);
      expect([1, 2, 3, 4].map((r) => ring(r).length)).toEqual([1, 2, 3, 4]);
      expect([1, 2, 3, 4].map((r) => ring(r).filter((x) => x.kind === 'active').length)).toEqual(id === 'bard' ? [1, 2, 1, 2] : [1, 1, 1, 2]);
      for (const x of cone) if (x.parent) expect(TALENTS[x.parent].ring).toBe(x.ring - 1);
    }
  });

  it('cone costs: own and neighbours 1, distance two 2, opposite forbidden', () => {
    expect(coneCost('barbarian', 'barbarian')).toBe(1);
    expect(coneCost('barbarian', 'rogue')).toBe(1);
    expect(coneCost('barbarian', 'warrior')).toBe(1);
    expect(coneCost('barbarian', 'cleric')).toBe(2);
    expect(coneCost('barbarian', 'wizard')).toBe(2);
    expect(coneCost('barbarian', 'bard')).toBeNull();
  });

  it('talents need points, any talent of the ring before, and never the opposite cone', () => {
    const c = createCharacter('T', 'barbarian', 9); // 3 talent points
    expect(unlockedAbilities(c)).toEqual(['roadRage']);
    const ring2 = Object.values(TALENTS).filter((t) => t.cone === 'barbarian' && t.ring === 2);
    const ring3 = Object.values(TALENTS).filter((t) => t.cone === 'barbarian' && t.ring === 3);
    expect(canLearn(c, 'hornBlast').reason).toMatch(/Ring 2/); // ring 3: needs any ring-2 talent
    expect(learnTalent(c, ring2.find((t) => t.id !== TALENTS.hornBlast.parent)!.id)).toBe(true); // not its drawn parent
    expect(ring3.every((t) => canLearn(c, t.id).ok)).toBe(true);
    expect(learnTalent(c, 'hornBlast')).toBe(true);
    expect(canLearn(c, 'happyHour').reason).toMatch(/forbidden/);
    expect(learnTalent(c, 'vlookup')).toBe(false); // costs 2, only 1 left
    expect(learnTalent(c, 'unexpectedItem')).toBe(true); // neighbour root, 1 point
    expect(c.talentPoints).toBe(0);
    expect(unlockedAbilities(c)).toEqual(['roadRage', 'doubleParking', 'hornBlast', 'unexpectedItem']);
  });

  it('a level-up refills every resource; companions at the Base earn 15% of the player XP', () => {
    const c = createCharacter('T', 'barbarian');
    c.cur = { dignity: 1, caffeine: 0, patience: 0 } as typeof c.cur;
    gainXp(c, xpToNext(1));
    expect(c.level).toBe(2);
    expect(c.cur).toEqual(maxStats(c));
    const s = newGame('P', 'bard');
    const stored = createCharacter('R', 'wizard');
    s.reserve.push(stored);
    baseShareXp(s, 100);
    expect(stored.xp).toBe(15);
  });

  it('weapons scale with stats by letter grade; accessories add stats', () => {
    const c = createCharacter('T', 'barbarian'); // Audacity 10
    const fists = attackPower(c);
    c.weapon = makeGear('newspaper'); // power 4, Audacity A: +3 at 10
    expect(attackPower(c)).toBe(fists + 3);
    c.accessory = makeGear('brassRings');
    expect(attackPower(c)).toBe(fists + 3); // 12 x 0.3 = 3.6 -> 3
    c.accessory = makeGear('pufferJacket');
    expect(maxStats(c).dignity).toBeGreaterThan(maxStats({ ...c, accessory: null }).dignity);
    expect(Object.values(ITEMS).filter((i) => i.scaling && i.soldAt.length)).toHaveLength(14); // 12 + legacy Umbrella, Keyring
    expect(Object.values(ITEMS).filter((i) => i.attrBonus)).toHaveLength(12);
    expect(shopStock('armorer', undefined, 'x').filter((x) => x.item.scaling || x.item.attrBonus)).toHaveLength(8); // 6 rotating + Umbrella, Keyring
  });

  it('migrates a version-3 save (stats, no talents) without wiping it', () => {
    const s = newGame('Old', 'cleric');
    gainXp(s.player, xpToNext(1) + xpToNext(2) + xpToNext(3) + xpToNext(4) + xpToNext(5));
    const data = JSON.parse(serialize(s));
    data.version = 3;
    delete data.player.talents;
    delete data.player.talentPoints;
    const m = deserialize(JSON.stringify(data));
    expect(m.player.level).toBe(6);
    expect(m.player.talents).toEqual(['takeTwo']);
    expect(m.player.talentPoints).toBe(2);
  });
});
