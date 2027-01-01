import { describe, expect, it } from 'vitest';
import { rollEncounter } from '../../src/combat';
import { ENEMIES, ENEMY_TIERS, enemiesForLevel, REGULAR_ENEMY_IDS } from '../../src/data/enemies';
import { ZONE_THEMES } from '../../src/data/zones';
import { makeQuest, onBattleWon, onWalked } from '../../src/quests';
import { exportText, readSave } from '../../src/saves';

function deserialize(text: string) {
  const res = readSave(text);
  if (res.outcome !== 'ok') throw new Error(`readSave failed: ${res.outcome}`);
  return res.state;
}
const serialize = (s: Parameters<typeof exportText>[0]) => exportText(s, null);
import { newGame } from '../../src/state';
import { markTip, nextTip, skipAllTips } from '../../src/tutorial';
import type { Poi } from '../../src/types';

const here: Poi = { id: 'p0', name: 'Bar', type: 'tavern', lat: 45, lon: 9 };

describe('enemy tiers', () => {
  it('every level from 1 to 33 has at least 4 regular enemies, and every theme has some', () => {
    for (let L = 1; L <= 33; L++) {
      expect(enemiesForLevel(L).length).toBeGreaterThanOrEqual(4);
      for (const t of ZONE_THEMES) expect(enemiesForLevel(L, t.enemies).length, `${t.key} L${L}`).toBeGreaterThanOrEqual(2);
    }
  });

  it('tiers keep base stats and XP close to tier 1 (scaling does the rest)', () => {
    const avg = (tier: number, k: 'hp' | 'xp') => {
      const es = REGULAR_ENEMY_IDS.map((id) => ENEMIES[id]).filter((e) => e.tier === tier);
      return es.reduce((a, e) => a + e[k], 0) / es.length;
    };
    for (const t of ENEMY_TIERS) {
      expect(avg(t.tier, 'xp')).toBeGreaterThan(11);
      expect(avg(t.tier, 'xp')).toBeLessThan(13);
      expect(avg(t.tier, 'hp')).toBeLessThan(21);
    }
  });

  it('a level 20 player meets downtown enemies, not pigeons', () => {
    const s = newGame('T', 'bard');
    s.player.level = 20;
    for (let i = 0; i < 200; i++) for (const e of rollEncounter(s)) expect(ENEMIES[e.id].tier).toBe(3);
  });

  it('Pest Control targets still show up after outlevelling them', () => {
    const s = newGame('T', 'bard');
    s.player.level = 20;
    s.quests.push({ id: 'q', kind: 'pestControl', title: 'P', text: '', rewardCoins: 1, rewardXp: 1, enemyId: 'pigeon', count: 3, progress: 0, done: false });
    let pigeons = 0;
    for (let i = 0; i < 300; i++) pigeons += rollEncounter(s).filter((e) => e.id === 'pigeon').length;
    expect(pigeons).toBeGreaterThan(20);
  });
});

describe('new quests', () => {
  it('Neighbourhood Watch counts any enemy', () => {
    const s = newGame('T', 'bard');
    const q = makeQuest('bounty', here, [], 1)!;
    s.quests.push(q);
    onBattleWon(s, ['pigeon', 'salesman']);
    expect(q.progress).toBe(2);
    onBattleWon(s, ['gymBro', 'founder', 'totem', 'rider']);
    expect(q.done).toBe(true);
    expect(q.progress).toBe(q.count);
  });

  it('Step Count completes after walking its distance', () => {
    const s = newGame('T', 'bard');
    const q = makeQuest('patrol', here, [], 1)!;
    s.quests.push(q);
    expect(q.count).toBeGreaterThanOrEqual(800);
    onWalked(s, q.count! - 1);
    expect(q.done).toBe(false);
    expect(onWalked(s, 5).length).toBe(1);
    expect(q.done).toBe(true);
    expect(q.rewardCoins).toBeLessThanOrEqual(150);
  });
});

describe('tips', () => {
  it('welcome first, then the rest only when they matter', () => {
    const s = newGame('T', 'barbarian');
    s.tips = []; // new games start with the welcome done: the guided tutorial covers it
    s.tutorial.done = true; // tips wait while the tutorial runs
    const ctx = { inRange: [] as string[] };
    expect(nextTip(s, ctx)?.id).toBe('welcome');
    markTip(s, 'welcome');
    expect(nextTip(s, ctx)).toBeNull();
    expect(nextTip(s, { inRange: ['armorer'] })?.id).toBe('weapons');
    s.player.statPoints = 2;
    expect(nextTip(s, ctx)?.id).toBe('stats');
    skipAllTips(s);
    expect(nextTip(s, { inRange: ['armorer'] })).toBeNull();
  });

  it('old saves skip the welcome tip; tips survive save/load', () => {
    const s = newGame('T', 'bard');
    s.tips = [];
    const old = JSON.parse(serialize(s));
    delete old.tips;
    expect(deserialize(JSON.stringify(old)).tips).toEqual(['welcome']);
    markTip(s, 'stats');
    expect(deserialize(serialize(s)).tips).toEqual(['stats']);
  });
});
