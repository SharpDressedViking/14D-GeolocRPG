import { describe, expect, it } from 'vitest';
import { exportText, readSave } from '../../src/saves';

function deserialize(text: string) {
  const res = readSave(text);
  if (res.outcome !== 'ok') throw new Error(`readSave failed: ${res.outcome}`);
  return res.state;
}
const serialize = (s: Parameters<typeof exportText>[0]) => exportText(s, null);
import { newGame } from '../../src/state';
import { processPosition } from '../../src/walk';
import { enemiesDefeated, noteBattle, notePlace } from '../../src/journal';
import { offset } from '../../src/util';

const HOME = { lat: 45.4642, lon: 9.19 };

describe('journal', () => {
  it('counts real walking but not debug moves', () => {
    const s = newGame('Test', 'bard');
    const t0 = Date.now();
    processPosition(s, { ...HOME, accuracy: 5, time: t0 }, false);
    for (let i = 1; i <= 5; i++) processPosition(s, { ...offset(HOME, 20 * i, 0), accuracy: 5, time: t0 + 16_000 * i }, false);
    expect(s.journal.metres).toBeGreaterThan(95);
    expect(s.journal.days).toBe(1);
    const before = s.journal.metres;
    processPosition(s, { ...offset(HOME, 300, 0), accuracy: 5, time: t0 + 90_000, simulated: true }, false);
    expect(s.journal.metres).toBe(before);
    expect(s.walk.total).toBeGreaterThan(before);
  });

  it('records fights, enemies and unique places', () => {
    const s = newGame('Test', 'bard');
    noteBattle(s, 'win', ['salesman', 'salesman'], false);
    noteBattle(s, 'lose');
    noteBattle(s, 'fled');
    notePlace(s, 'node/1');
    notePlace(s, 'node/1');
    expect(s.journal.fightsWon).toBe(1);
    expect(s.journal.fightsLost).toBe(1);
    expect(s.journal.fled).toBe(1);
    expect(enemiesDefeated(s)).toBe(2);
    expect(s.journal.places).toEqual(['node/1']);
  });

  it('old saves get a journal starting from their lifetime distance', () => {
    const s = newGame('Old', 'rogue');
    s.walk.total = 4200;
    const data = JSON.parse(serialize(s));
    delete data.journal;
    delete data.settings.mapStyle;
    data.version = 5;
    const loaded = deserialize(JSON.stringify(data));
    expect(loaded.journal.metres).toBe(4200);
    expect(loaded.journal.fightsWon).toBe(0);
    expect(loaded.settings.mapStyle).toBe('night');
  });
});
