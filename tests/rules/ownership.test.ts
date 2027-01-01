import { parseSync } from 'vite';
import { describe, expect, it } from 'vitest';
import { checkOwnershipAst } from '../../scripts/check-static.mjs';
import { newGame } from '../../src/state';
import * as tracking from '../../src/tracking';
import type { Poi, Quest } from '../../src/types';

const SRC_FILES = import.meta.glob('../../src/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const HOME = { lat: 45, lon: 9 };
const SAMPLE_POIS: Poi[] = [
  { id: 't1', name: 'Test Tavern', type: 'tavern', lat: 45.001, lon: 9 },
  { id: 'g1', name: 'Test Guild', type: 'guild', lat: 45.002, lon: 9 },
  { id: 's1', name: 'Test Shop', type: 'emporium', lat: 45.001, lon: 9.001 },
];

describe('DES-21 state ownership', () => {
  it('calling every exported function of tracking.ts changes at most s.tracked (story, tutorial, quest branches)', () => {
    // 1. Story branch
    const storyState = newGame('Owner', 'bard');
    storyState.tutorial.done = true;
    storyState.campaign.started = true;
    storyState.campaign.step = 0;
    storyState.campaign.place = null;
    const storyBefore = structuredClone(storyState);

    expect(tracking.activeTrack(storyState)).toBe('story');
    expect(tracking.trackTarget(storyState, HOME, SAMPLE_POIS)).toBeNull();
    expect({ ...storyState, tracked: storyBefore.tracked }).toEqual(storyBefore);

    tracking.setTrack(storyState, 'story');
    expect(storyState.tracked).toBe('story');
    expect({ ...storyState, tracked: storyBefore.tracked }).toEqual(storyBefore);

    // 2. Tutorial branch (active tutorial across sub-steps)
    const tutState = newGame('TutOwner', 'rogue');
    tutState.tutorial.done = false;
    tutState.tutorial.tavernId = 't1';
    tutState.tutorial.shopId = 's1';
    tutState.tutorial.places = [...SAMPLE_POIS];
    tutState.tutorial.spawnId = 'sp1';
    tutState.spawns = [{ id: 'sp1', lat: 45.0005, lon: 9, expires: 9e12, enemies: [{ id: 'pigeon', level: 1 }] }];
    for (let step = 0; step < 7; step++) {
      tutState.tutorial.step = step;
      if (step === 5) {
        tutState.tutorial.zone = {
          id: 'tz1', name: 'Tut Zone', theme: 'parking', lat: 45.001, lon: 9,
          found: true, wave: 0, cleared: false, lost: false, tutorial: true,
        };
      }
      const tutBefore = structuredClone(tutState);
      expect(tracking.activeTrack(tutState)).toBe('tutorial');
      tracking.trackTarget(tutState, HOME, SAMPLE_POIS);
      tracking.setTrack(tutState, 'q-other');
      expect({ ...tutState, tracked: tutBefore.tracked }).toEqual(tutBefore);
    }

    // 3. Quest branch (all quest kinds + done hand-in)
    const qState = newGame('QuestOwner', 'cleric');
    qState.tutorial.done = true;
    qState.campaign.started = false;
    const quests: Quest[] = [
      { id: 'q-del', kind: 'delivery', title: 'Del', text: 'Del', pickupPoi: SAMPLE_POIS[0], dropPoi: SAMPLE_POIS[1], pickedUp: false, rewardCoins: 10, rewardXp: 10, done: false },
      { id: 'q-pest', kind: 'pestControl', title: 'Pest', text: 'Pest', enemyId: 'pigeon', count: 2, progress: 0, rewardCoins: 10, rewardXp: 10, done: false },
      { id: 'q-bounty', kind: 'bounty', title: 'Bounty', text: 'Bounty', count: 1, progress: 0, rewardCoins: 10, rewardXp: 10, done: false },
      { id: 'q-errands', kind: 'errands', title: 'Errands', text: 'Errands', placeType: 'tavern', count: 1, progress: 0, visited: [], rewardCoins: 10, rewardXp: 10, done: false },
      { id: 'q-done', kind: 'patrol', title: 'Done', text: 'Done', count: 100, progress: 100, rewardCoins: 10, rewardXp: 10, done: true },
    ];
    qState.quests = quests;
    qState.spawns = [{ id: 'sp1', lat: 45.0005, lon: 9, expires: 9e12, enemies: [{ id: 'pigeon', level: 1 }] }];
    for (const q of quests) {
      qState.tracked = q.id;
      const qBefore = structuredClone(qState);
      expect(tracking.activeTrack(qState)).toBe(q.id);
      tracking.trackTarget(qState, HOME, SAMPLE_POIS);
      tracking.setTrack(qState, q.id);
      expect({ ...qState, tracked: qBefore.tracked }).toEqual(qBefore);
    }
  });

  it('no source file outside DES-21 owners writes s.campaign, s.tutorial or s.journal (AST check)', () => {
    const errors: string[] = [];
    for (const [path, content] of Object.entries(SRC_FILES)) {
      const rel = path.replace(/^.*\/src\//, '');
      const parsed = parseSync(rel, content);
      expect(parsed.errors ?? []).toEqual([]);
      checkOwnershipAst(rel, parsed.program, errors);
    }
    expect(errors).toEqual([]);
  });
});

describe('DES-15 UI state ownership', () => {
  const UI_FILES = import.meta.glob('../../src/ui/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  const FORBIDDEN_UI_WRITE_RE =
    /\b(?:app\.)?(?:s|offer|curOffer)\.(?:coins|inventory|gear|companions|quests|tavernOffers|rewardCards|reserve|base|player|spawns|zones|humiliatedUntil|battle|log|cooldowns)(?:\.\w+|\[[^\]]+\])*\s*(?:[+\-*/]?=[^=]|\+\+|--|\.(?:push|splice|shift|unshift|pop|sort|reverse)\s*\()|delete\s+(?:app\.)?(?:s|offer|curOffer)\.(?:inventory|tavernOffers|cooldowns)/;

  it('no file in src/ui/ directly mutates GameState fields outside settings, tracked, and tips', () => {
    const hits: string[] = [];
    for (const [path, content] of Object.entries(UI_FILES)) {
      const lines = content.split(/\r?\n/);
      lines.forEach((line, i) => {
        const trimmed = line.trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
        if (FORBIDDEN_UI_WRITE_RE.test(line)) hits.push(`${path}:${i + 1}: ${trimmed}`);
      });
    }
    expect(hits).toEqual([]);
  });
});

describe('DES-77 companion creation ownership (INV-28)', () => {
  function stripCommentsAndStrings(code: string): string {
    return code
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/\/\/[^\n]*/g, ' ')
      .replace(/`(?:\\[\s\S]|[^`\\])*`/g, '""')
      .replace(/'(?:\\.|[^'\\])*'/g, '""')
      .replace(/"(?:\\.|[^"\\])*"/g, '""');
  }

  it('autoTalents does not exist anywhere in src/', () => {
    const hits: string[] = [];
    for (const [path, content] of Object.entries(SRC_FILES)) {
      const stripped = stripCommentsAndStrings(content);
      if (/\bautoTalents\b/.test(stripped)) hits.push(path);
    }
    expect(hits).toEqual([]);
  });

  it('createCharacter is only called in build.ts (companions), state.ts (player), and character.ts (definition/createUnique)', () => {
    const allowedCalls = new Map<string, number>([
      ['build.ts', 1],
      ['state.ts', 1],
      ['character.ts', 1],
    ]);
    const found = new Map<string, number>();
    const unexpected: string[] = [];

    for (const [path, content] of Object.entries(SRC_FILES)) {
      const rel = path.replace(/^.*\/src\//, '');
      const parsed = parseSync(rel, content);
      expect(parsed.errors ?? []).toEqual([]);

      const visit = (node: any): void => {
        if (!node || typeof node !== 'object') return;
        if (node.type === 'CallExpression' && node.callee?.type === 'Identifier' && node.callee.name === 'createCharacter') {
          found.set(rel, (found.get(rel) ?? 0) + 1);
          if (!allowedCalls.has(rel)) unexpected.push(rel);
        }
        // Also forbid aliasing createCharacter to call it indirectly
        if (node.type === 'VariableDeclarator' && node.init?.type === 'Identifier' && node.init.name === 'createCharacter') {
          unexpected.push(`${rel}:alias`);
        }
        for (const k of Object.keys(node)) {
          const v = node[k];
          if (Array.isArray(v)) v.forEach(visit);
          else if (v && typeof v === 'object' && 'type' in v) visit(v);
        }
      };
      visit(parsed.program);
    }

    expect(unexpected).toEqual([]);
    for (const [file, maxCount] of allowedCalls) {
      expect(found.get(file) ?? 0, `createCharacter calls in ${file}`).toBe(maxCount);
    }
  });
});
