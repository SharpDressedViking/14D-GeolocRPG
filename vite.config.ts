import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { nativeHash } from './scripts/native-hash.mjs';
import { collectWebEntries, computeRelease, computeWebHash, readSaveVersion } from './scripts/version.mjs';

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
        const scriptIdx = html.search(/<script\b/i);
        if (scriptIdx >= 0) {
          return `${html.slice(0, scriptIdx)}${meta}\n    ${html.slice(scriptIdx)}`;
        }
        return html.replace('</head>', `    ${meta}\n  </head>`);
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
function swPlugin(): Plugin {
  return {
    name: 'urban-quest-sw',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map')).sort();
      const bundleEntries = files.map((f) => {
        const b = bundle[f];
        const content = b.type === 'chunk' ? b.code : typeof b.source === 'string' ? b.source : Buffer.from(b.source);
        return { path: f, content };
      });
      const publicDir = fileURLToPath(new URL('./public', import.meta.url));
      const swPath = fileURLToPath(new URL('./sw/sw.js', import.meta.url));
      const rootDir = fileURLToPath(new URL('.', import.meta.url));
      const version = computeWebHash(collectWebEntries(bundleEntries, publicDir, swPath));
      const versionJson = {
        release: computeRelease(),
        web: version,
        native: nativeHash(rootDir),
        save: readSaveVersion(rootDir),
      };
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(versionJson) });
      const src = readFileSync(swPath, 'utf8')
        .replace("const VERSION = '__VERSION__'", `const VERSION = '${version}'`)
        .replace('const PRECACHE = __PRECACHE__', `const PRECACHE = ${JSON.stringify(files)}`);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}

// base './' so the build works on GitHub Pages under /<repo>/ and inside Capacitor.
export default defineConfig({
  base: './',
  build: { target: 'es2020' },
  plugins: [cspPlugin(), swPlugin()],
});
