import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

const ROOT = process.cwd();
const EXPECTED_CSP =
  "connect-src 'self' https://overpass.private.coffee https://ovp.dresel.systems https://overpass-api.de https://sharpdressedviking.github.io; img-src 'self' data: blob: https://tile.openstreetmap.org";

describe('CSP, user agent, and map tiles (DES-24, DES-27, DES-57)', () => {
  it('dist/index.html contains DES-24 CSP before every script, and source index.html omits it', () => {
    const srcHtml = readFileSync(join(ROOT, 'index.html'), 'utf8');
    assert.ok(!/Content-Security-Policy/i.test(srcHtml), 'source index.html (dev) must not contain CSP');

    const distPath = join(ROOT, 'dist', 'index.html');
    assert.ok(existsSync(distPath), 'dist/index.html must exist (run npm run build first)');
    const distHtml = readFileSync(distPath, 'utf8');

    const metaMatch = distHtml.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"\s*\/?>/i);
    assert.ok(metaMatch, 'dist/index.html must contain Content-Security-Policy meta tag');
    assert.equal(metaMatch[1], EXPECTED_CSP);

    const metaIndex = metaMatch.index ?? -1;
    const firstScriptIndex = distHtml.search(/<script\b/i);
    assert.ok(firstScriptIndex > metaIndex, 'CSP meta tag must appear before every <script>');

    const directives = metaMatch[1]
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => s.split(/\s+/)[0]);
    assert.deepEqual(directives, ['connect-src', 'img-src']);
  });

  it('capacitor.config.json contains appendUserAgent and DES-57 CapacitorUpdater values', () => {
    const cfg = JSON.parse(readFileSync(join(ROOT, 'capacitor.config.json'), 'utf8'));
    assert.equal(cfg.appendUserAgent, 'UrbanQuest');
    assert.deepEqual(cfg.plugins?.CapacitorUpdater, {
      autoUpdate: false,
      statsUrl: '',
      resetWhenUpdate: true,
      builtinMinimum: false,
      appReadyTimeout: 15000,
    });
  });

  it('src/ui/map.ts uses DES-27 tile URL, maxZoom 19, and OSM attribution', () => {
    const mapSrc = readFileSync(join(ROOT, 'src', 'ui', 'map.ts'), 'utf8');
    assert.ok(mapSrc.includes('https://tile.openstreetmap.org/{z}/{x}/{y}.png'));
    assert.match(mapSrc, /maxZoom:\s*19\b/);
    assert.match(mapSrc, /OpenStreetMap contributors/);
  });

  it('sw/sw.js does not prefetch map tiles during install', () => {
    const swSrc = readFileSync(join(ROOT, 'sw', 'sw.js'), 'utf8');
    const installBlock = swSrc.match(/addEventListener\(\s*'install'[\s\S]*?\}\);/);
    assert.ok(installBlock, 'sw/sw.js must have an install listener');
    assert.ok(!/tile\.openstreetmap\.org/i.test(installBlock[0]), 'install handler must not prefetch OSM tiles');
    assert.ok(!/fetch\s*\(/i.test(installBlock[0]), 'install handler must not fetch tiles');
  });
});
