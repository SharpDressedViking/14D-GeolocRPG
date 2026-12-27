import { describe, expect, it } from 'vitest';
import { activeTrack, setTrack, STORY_TRACK, trackTarget } from '../../src/tracking';
import { guideTick } from '../../src/guide';
import { newGame } from '../../src/state';
import type { Poi, Quest } from '../../src/types';
import { offset } from '../../src/util';

const HOME = { lat: 45.4642, lon: 9.19 };
const quest = (id: string, extra: Partial<Quest>): Quest => ({ id, kind: 'bounty', title: id, text: '', rewardCoins: 1, rewardXp: 1, done: false, ...extra });

describe('active mission and its arrow', () => {
  it('points at the tutorial objective while the tutorial runs, whatever is chosen', () => {
    const s = newGame('T', 'bard');
    guideTick(s, HOME, [], new Set(), true);
    s.quests.push(quest('q1', {}));
    setTrack(s, 'q1');
    expect(activeTrack(s)).toBe('tutorial');
    const sp = s.spawns.find((x) => x.tutorial)!;
    expect(trackTarget(s, HOME, [])).toMatchObject({ lat: sp.lat, lon: sp.lon });
  });

  it('follows the chosen quest after the tutorial; done quests point to the nearest Tavern or Guild', () => {
    const s = newGame('T', 'bard');
    s.tutorial.done = true;
    const bar: Poi = { id: 'bar', name: 'Bar', type: 'tavern', ...offset(HOME, 300, 0) };
    const bank: Poi = { id: 'bank', name: 'Bank', type: 'guild', ...offset(HOME, 100, 0) };
    const pharma: Poi = { id: 'ph', name: 'Pharmacy', type: 'alchemist', ...offset(HOME, 0, 200) };
    s.quests.push(quest('errand', { kind: 'errands', placeType: 'alchemist', visited: [], count: 1, progress: 0 }));
    s.quests.push(quest('bounty', { count: 2, progress: 0 }));
    expect(activeTrack(s)).toBe('errand'); // nothing chosen: the first quest
    expect(trackTarget(s, HOME, [bar, bank, pharma])?.label).toBe('Pharmacy');
    setTrack(s, 'bounty');
    expect(trackTarget(s, HOME, [bar, bank, pharma])).toBeNull(); // no enemy on the map
    s.spawns.push({ id: 'sp', ...offset(HOME, 50, 50), enemies: [{ id: 'pigeon', level: 1 }], expires: Date.now() + 60_000 });
    expect(trackTarget(s, HOME, [])?.label).toBe('Veteran Pigeon');
    s.quests[1].done = true;
    expect(trackTarget(s, HOME, [bar, bank, pharma])?.label).toBe('Bank');
    // a quest that is gone falls back to the story when it runs, else the first quest
    s.quests = s.quests.filter((q) => q.id !== 'bounty');
    expect(activeTrack(s)).toBe('errand');
    s.campaign.started = true;
    expect(activeTrack(s)).toBe(STORY_TRACK);
  });
});
