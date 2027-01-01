import { describe, expect, it } from 'vitest';
import { act, actionsPerRound, alive, current, startBattle, stepAuto, upcomingTurns } from '../../src/combat';
import { createCharacter, gainXp } from '../../src/character';
import { exportText, readSave } from '../../src/saves';

function deserialize(text: string) {
  const res = readSave(text);
  if (res.outcome !== 'ok') throw new Error(`readSave failed: ${res.outcome}`);
  return res.state;
}
const serialize = (s: Parameters<typeof exportText>[0]) => exportText(s, null);
import { newGame } from '../../src/state';

describe('speed-based turns', () => {
  it('fast fighters act sooner and more often', () => {
    const s = newGame('T', 'rogue'); // Commuter Reflexes 10
    s.player.attrs.reflexes = 30;
    s.player.cur.dignity = 9999;
    const slow = createCharacter('Slowpoke', 'wizard'); // Reflexes 1
    slow.cur.dignity = 9999;
    s.companions.push(slow);
    const b = startBattle(s, [{ id: 'pigeon', level: 1 }]);
    b.enemies[0].hp = b.enemies[0].maxHp = 1e6;
    const counts: Record<string, number> = {};
    for (let i = 0; i < 60 && !b.outcome; i++) {
      const c = current(b)!;
      counts[c.key] = (counts[c.key] ?? 0) + 1;
      if (b.phase === 'input') act(b, s, { type: 'attack', target: 'e0' });
      else stepAuto(b, s);
    }
    expect(counts.p0).toBeGreaterThan(counts.p1 * 1.5);
    expect(actionsPerRound(b.party[0])).toBeGreaterThan(actionsPerRound(b.party[1]));
  });

  it('shows the planned order, the current actor first, fast ones more than once', () => {
    const s = newGame('T', 'rogue');
    s.player.attrs.reflexes = 40;
    const b = startBattle(s, [{ id: 'pigeon', level: 1 }]);
    const next = upcomingTurns(b, 8);
    expect(next[0]).toBe(current(b));
    expect(next.filter((c) => c.key === 'p0').length).toBeGreaterThan(next.filter((c) => c.key === 'e0').length);
    expect(next.every(alive)).toBe(true);
  });
});

describe('companion growth', () => {
  it('companions keep their points for the player to spend, and saves keep them', () => {
    const s = newGame('T', 'bard');
    const c = createCharacter('Ugo', 'cleric');
    s.companions.push(c);
    gainXp(c, 5000);
    expect(c.statPoints).toBeGreaterThan(0);
    const before = { ...c.attrs };
    const loaded = deserialize(serialize(s));
    expect(loaded.companions[0].statPoints).toBe(c.statPoints);
    expect(loaded.companions[0].attrs).toEqual(before);
  });
});

describe('Skip the Queue', () => {
  it('gives an extra turn on every use, but not from the extra turn itself', () => {
    const s = newGame('T', 'rogue');
    s.player.attrs.reflexes = 60; // acts ~2x per round: two uses can fall in the same round
    s.player.talents.push('skipQueue');
    s.player.cur.dignity = 9999;
    s.player.cur.caffeine = 9999;
    const b = startBattle(s, [{ id: 'pigeon', level: 1 }]);
    b.enemies[0].hp = b.enemies[0].maxHp = 1e6;
    let uses = 0;
    for (let i = 0; i < 40 && !b.outcome; i++) {
      if (b.phase !== 'input') { stepAuto(b, s); continue; }
      // Skip the Queue on every normal turn, plain attack on the extra turn it gives.
      if (b.bonusTurn === 'p0') act(b, s, { type: 'attack', target: 'e0' });
      else { act(b, s, { type: 'ability', id: 'skipQueue', target: 'e0' }); uses++; }
    }
    const granted = b.log.filter((l) => l.includes('slips to the front')).length;
    expect(uses).toBeGreaterThanOrEqual(3);
    expect(granted).toBe(uses);
    expect(b.log.some((l) => l.includes('no extra turn'))).toBe(false);
  });

  it('cannot chain from the extra turn', () => {
    const s = newGame('T', 'rogue');
    s.player.talents.push('skipQueue');
    s.player.cur.dignity = 9999;
    s.player.cur.caffeine = 9999;
    const b = startBattle(s, [{ id: 'pigeon', level: 1 }]);
    b.enemies[0].hp = b.enemies[0].maxHp = 1e6;
    while (b.phase !== 'input') stepAuto(b, s);
    act(b, s, { type: 'ability', id: 'skipQueue', target: 'e0' });
    expect(current(b)!.key).toBe('p0');
    act(b, s, { type: 'ability', id: 'skipQueue', target: 'e0' });
    expect(b.log.some((l) => l.includes('no extra turn'))).toBe(true);
  });
});

describe('VLOOKUP exposure', () => {
  it('lasts for the caster\'s next 2 turns even against a much faster enemy', () => {
    const s = newGame('T', 'wizard');
    s.player.attrs.reflexes = 0;
    s.player.cur.dignity = 9999;
    s.player.cur.caffeine = 9999;
    const b = startBattle(s, [{ id: 'pigeon', level: 20 }]); // enemy acts several times per wizard turn
    const e = b.enemies[0];
    e.hp = e.maxHp = 1e7;
    let casts = 0;
    const seen: boolean[] = [];
    for (let i = 0; i < 200 && !b.outcome && seen.length < 3; i++) {
      s.player.cur.dignity = 9999;
      if (b.phase === 'input') {
        if (casts > 0) seen.push((e.statuses.exposed ?? 0) > 0);
        if (casts === 0) { act(b, s, { type: 'ability', id: 'vlookup', target: 'e0' }); casts++; }
        else act(b, s, { type: 'attack', target: 'e0' });
      } else stepAuto(b, s);
    }
    // Exposed at the start of the caster's next two turns, gone at the third.
    expect(seen).toEqual([true, true, false]);
  });
});
