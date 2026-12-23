import { describe, expect, it } from 'vitest';
import { placeBase } from '../../src/base';
import { newGame } from '../../src/state';

describe('base move resets active story step (DES-42)', () => {
  it('resets progress, visited, place, zone, and rejected without consuming day or rerollDay', () => {
    const s = newGame('Elena', 'barbarian');
    s.coins = 5000;
    s.campaign.started = true;
    s.campaign.progress = 3;
    s.campaign.visited = ['cafe'];
    s.campaign.place = { lat: 45.0, lon: 9.0, name: 'Old Place', poiId: 'p1', checked: true };
    s.campaign.zone = {
      id: 'story:0:1',
      name: 'Old Zone',
      theme: 'queue',
      place: 'Old Place',
      lat: 45.0,
      lon: 9.0,
      found: true,
      wave: 0,
      cleared: false,
      story: true,
      run: false,
    };
    s.campaign.rejected = ['p2'];
    s.campaign.doneToday = 1;
    s.campaign.lastDoneDay = '2026-06-15';
    s.campaign.rerollDay = '2026-06-15';

    // First setup also resets because centre shifts from player to Base
    const r1 = placeBase(s, { lat: 45.01, lon: 9.01 }, Date.now());
    expect(r1.ok).toBe(true);
    expect(s.campaign.started).toBe(true);
    expect(s.campaign.progress).toBe(0);
    expect(s.campaign.visited).toEqual([]);
    expect(s.campaign.place).toBeNull();
    expect(s.campaign.zone).toBeNull();
    expect(s.campaign.rejected).toEqual([]);
    expect(s.campaign.doneToday).toBe(1);
    expect(s.campaign.lastDoneDay).toBe('2026-06-15');
    expect(s.campaign.rerollDay).toBe('2026-06-15');
  });

  it('leaves a running story zone untouched when moving Base', () => {
    const s = newGame('Elena', 'barbarian');
    s.coins = 5000;
    s.campaign.started = true;
    const z = {
      id: 'story:0:1',
      name: 'Running Zone',
      theme: 'queue' as const,
      place: 'Square',
      lat: 45.0,
      lon: 9.0,
      found: true,
      wave: 1,
      cleared: false,
      story: true,
      run: true,
    };
    s.campaign.zone = z;
    s.campaign.place = { lat: 45.0, lon: 9.0, name: 'Square', poiId: 'p1', checked: true };

    placeBase(s, { lat: 45.02, lon: 9.02 }, Date.now());
    expect(s.campaign.zone).toEqual(z);
    expect(s.campaign.place).not.toBeNull();
  });
});
