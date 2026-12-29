import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createServer } from 'vite';

const ROOT = process.cwd();
const EXPECTED_CSP =
  "connect-src 'self' https://overpass.private.coffee https://ovp.dresel.systems https://overpass-api.de https://sharpdressedviking.github.io; img-src 'self' data: blob: https://tile.openstreetmap.org";

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('CSP, user agent, and map tiles (DES-24, DES-27, DES-57)', () => {
  it('dist/index.html contains DES-24 CSP before every script, and dev server omits it', async () => {
    const srcHtml = readFileSync(join(ROOT, 'index.html'), 'utf8');
    assert.ok(!/Content-Security-Policy/i.test(srcHtml), 'source index.html must not contain CSP');

    const server = await createServer({
      root: ROOT,
      configFile: join(ROOT, 'vite.config.ts'),
      logLevel: 'silent',
      server: { port: 0, host: '127.0.0.1' },
    });
    try {
      await server.listen();
      const addr = server.httpServer?.address();
      assert.ok(addr && typeof addr === 'object', 'dev server must bind a local port');
      const res = await fetch(`http://127.0.0.1:${addr.port}/`);
      assert.ok(res.ok, 'dev server must serve index.html');
      const devHtml = await res.text();
      assert.ok(!/Content-Security-Policy/i.test(devHtml), 'page served in dev must not contain CSP');
    } finally {
      await server.close();
    }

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

  it('sw/sw.js does not prefetch map tiles anywhere in the file', () => {
    const swSrc = stripComments(readFileSync(join(ROOT, 'sw', 'sw.js'), 'utf8'));

    // install and activate handlers must never fetch or reference tiles
    for (const evt of ['install', 'activate']) {
      const block = swSrc.match(new RegExp(`addEventListener\\(\\s*'${evt}'[\\s\\S]*?\\n\\}\\);`));
      assert.ok(block, `sw/sw.js must have an ${evt} listener`);
      assert.ok(!/tile\.openstreetmap\.org/i.test(block[0]), `${evt} handler must not reference OSM tiles`);
      assert.ok(!/\bfetch\s*\(/i.test(block[0]), `${evt} handler must not call fetch()`);
      assert.ok(!/\bfetchTile\s*\(/i.test(block[0]), `${evt} handler must not call fetchTile()`);
    }

    // No tile URL construction anywhere in sw/sw.js (only hostname checks are allowed)
    assert.ok(!/https?:\/\/[^\s'"]*tile\.openstreetmap\.org/i.test(swSrc), 'sw/sw.js must not construct OSM tile URLs');

    // Only the two hostname checks in the fetch handler may mention tile.openstreetmap.org
    const tileHostMatches = swSrc.match(/tile\.openstreetmap\.org/gi) ?? [];
    assert.equal(tileHostMatches.length, 2, 'tile.openstreetmap.org may only appear in the fetch hostname check');

    // Only the 4 expected fetch() calls (page, asset, 2 inside fetchTile) and 2 fetchTile() calls (stale refresh, miss)
    const fetchCalls = swSrc.match(/\bfetch\s*\(/g) ?? [];
    assert.equal(fetchCalls.length, 4, 'sw/sw.js must only contain the 4 expected fetch() calls');

    const fetchTileCalls = swSrc.match(/\bfetchTile\s*\(/g) ?? [];
    // 1 definition + 2 calls inside tile()
    assert.equal(fetchTileCalls.length, 3, 'sw/sw.js must not call fetchTile() extra times for prefetching');
  });
});
