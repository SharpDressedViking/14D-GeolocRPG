import { describe, expect, it } from 'vitest';
import { autoSpend, createCharacter, gainXp, maxStats, spendPoint, xpToNext } from '../src/character';
import { CLASSES, CLASS_IDS, ABILITIES } from '../src/data/classes';
import { STAT_IDS } from '../src/data/stats';
import { deserialize, newGame, serialize } from '../src/state';

describe('classes and stats', () => {
  it('has 6 classes whose starting stats form a latin square of 10/7/5/4/3/1', () => {
    expect(CLASS_IDS).toHaveLength(6);
    for (const id of CLASS_IDS) {
      expect(STAT_IDS.map((s) => CLASSES[id].attrs[s]).sort((a, b) => a - b)).toEqual([1, 3, 4, 5, 7, 10]);
      for (const ab of CLASSES[id].abilities) expect(ABILITIES[ab]).toBeDefined();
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
    for (const c of [data.player, ...data.companions]) { delete c.attrs; delete c.statPoints; }
    const m = deserialize(JSON.stringify(data));
    expect(m.player.level).toBe(3);
    expect(m.player.attrs).toEqual(CLASSES.wizard.attrs);
    expect(m.player.statPoints).toBe(4);
    expect(m.companions[0].statPoints).toBe(0);
    expect(m.companions[0].attrs.streetSmarts).toBeGreaterThan(CLASSES.cleric.attrs.streetSmarts);
  });
});
