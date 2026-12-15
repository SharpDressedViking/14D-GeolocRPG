import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/**
 * Emits sw.js (from sw/sw.js) with the list of built files to precache, so the
 * game shell loads with no network. The version changes whenever any file does.
 */
function swPlugin(): Plugin {
  return {
    name: 'urban-quest-sw',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map')).sort();
      const hash = createHash('sha256');
      for (const f of files) {
        const b = bundle[f];
        hash.update(f);
        hash.update(b.type === 'chunk' ? b.code : typeof b.source === 'string' ? b.source : Buffer.from(b.source));
      }
      const src = readFileSync(new URL('./sw/sw.js', import.meta.url), 'utf8')
        .replace("const VERSION = '__VERSION__'", `const VERSION = '${hash.digest('hex').slice(0, 12)}'`)
        .replace('const PRECACHE = __PRECACHE__', `const PRECACHE = ${JSON.stringify(files)}`);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}

// base './' so the build works on GitHub Pages under /<repo>/ and inside Capacitor.
export default defineConfig({
  base: './',
  build: { target: 'es2020' },
  plugins: [swPlugin()],
});
