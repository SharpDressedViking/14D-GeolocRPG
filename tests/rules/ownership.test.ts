import { describe, expect, it } from 'vitest';
import { newGame } from '../../src/state';
import * as tracking from '../../src/tracking';

const SRC_FILES = import.meta.glob('../../src/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const ALLOWED_OWNERS = new Set([
  'campaign.ts',
  'guide.ts',
  'journal.ts',
  'saves.ts', // deserialization/migration only
]);
const WRITE_RE = /\.(campaign|tutorial|journal)(\.\w+)*\s*([+\-*/]?=[^=])|\.(campaign|tutorial|journal)\.\w+\s*(\+\+|--)|delete\s+[\w.]+\.(campaign|tutorial|journal)/;

describe('DES-21 state ownership', () => {
  it('calling every exported function of tracking.ts changes at most s.tracked', () => {
    const s = newGame('Owner', 'bard');
    s.tutorial.done = true;
    s.campaign.started = true;
    s.campaign.step = 0;
    s.campaign.place = null;
    const before = structuredClone(s);

    expect(tracking.activeTrack(s)).toBe('story');
    expect(tracking.trackTarget(s, { lat: 45, lon: 9 }, [])).toBeNull();
    expect({ ...s, tracked: before.tracked }).toEqual(before);

    tracking.setTrack(s, 'q-1');
    expect(s.tracked).toBe('q-1');
    expect({ ...s, tracked: before.tracked }).toEqual(before);
  });

  it('no source file outside DES-21 owners writes s.campaign, s.tutorial or s.journal', () => {
    const hits: string[] = [];
    for (const [path, content] of Object.entries(SRC_FILES)) {
      const name = path.split('/').pop()!;
      if (ALLOWED_OWNERS.has(name)) continue;
      const lines = content.split(/\r?\n/);
      lines.forEach((line, i) => {
        const trimmed = line.trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
        if (WRITE_RE.test(line)) hits.push(`${path}:${i + 1}: ${trimmed}`);
      });
    }
    expect(hits).toEqual([]);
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
