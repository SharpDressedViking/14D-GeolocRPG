import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { nativeHash } from './scripts/native-hash.mjs';
import { collectDistEntries, computeRelease, computeWebHash, readSaveVersion } from './scripts/version.mjs';

export const CSP_CONTENT =
  "connect-src 'self' https://overpass.private.coffee https://ovp.dresel.systems https://overpass-api.de https://sharpdressedviking.github.io; img-src 'self' data: blob: https://tile.openstreetmap.org";

/**
 * Inserts the DES-24 Content-Security-Policy meta tag into index.html before any <script>
 * in production builds only (not in dev).
 */
function cspPlugin(): Plugin {
  return {
    name: 'urban-quest-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const meta = `<meta http-equiv="Content-Security-Policy" content="${CSP_CONTENT}">`;
        const headCloseIdx = html.search(/<\/head>/i);
        if (headCloseIdx >= 0) {
          const headPart = html.slice(0, headCloseIdx);
          const scriptIdx = headPart.search(/<script\b/i);
          if (scriptIdx >= 0) {
            return `${html.slice(0, scriptIdx)}${meta}\n    ${html.slice(scriptIdx)}`;
          }
          return `${headPart}  ${meta}\n  ${html.slice(headCloseIdx)}`;
        }
        return html;
      },
    },
  };
}

/**
 * Emits version.json ({ release, web, native, save }) next to the build (DES-53):
 * the Android app compares its own copy with update.json to decide whether to update (src/update.ts).
 * Emits sw.js (from sw/sw.js) with the list of built files to precache, so the
 * game shell loads with no network.
 */
const STATIC_PRECACHE = new Set(['manifest.webmanifest', 'favicon.png', 'logo.png', 'icon-192.png']);

function swPlugin(): Plugin {
  let outDir = 'dist';
  let rootDir = fileURLToPath(new URL('.', import.meta.url));
  return {
    name: 'urban-quest-sw',
    apply: 'build',
    configResolved(config) {
      rootDir = config.root;
      outDir = join(config.root, config.build.outDir);
    },
    closeBundle() {
      const swPath = join(rootDir, 'sw', 'sw.js');
      const entries = collectDistEntries(outDir, swPath);
      const version = computeWebHash(entries);
      const precacheFiles = entries
        .map((e) => e.path)
        .filter((p) => p !== 'sw/sw.js' && !STATIC_PRECACHE.has(p))
        .sort();
      const versionJson = {
        release: computeRelease(),
        web: version,
        native: nativeHash(rootDir),
        save: readSaveVersion(rootDir),
      };
      writeFileSync(join(outDir, 'version.json'), JSON.stringify(versionJson));
      const src = readFileSync(swPath, 'utf8')
        .replace("const VERSION = '__VERSION__'", `const VERSION = '${version}'`)
        .replace('const PRECACHE = __PRECACHE__', `const PRECACHE = ${JSON.stringify(precacheFiles)}`);
      writeFileSync(join(outDir, 'sw.js'), src);
    },
  };
}

// base './' so the build works on GitHub Pages under /<repo>/ and inside Capacitor.
export default defineConfig({
  base: './',
  build: { target: 'chrome87' },
  plugins: [cspPlugin(), swPlugin()],
});
