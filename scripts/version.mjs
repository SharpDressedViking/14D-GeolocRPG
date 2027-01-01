import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

function walkFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walkFiles(p, out);
    else out.push(p);
  }
  return out;
}

/** DES-53: release = 1000 + github.run_number in release.yml; 0 outside CI. */
export function computeRelease(env = process.env) {
  const raw = env.GITHUB_RUN_NUMBER;
  if (!raw) return 0;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? 1000 + n : 0;
}

/** DES-53: save = SAVE_VERSION from src/state.ts. */
export function readSaveVersion(root = process.cwd()) {
  const text = readFileSync(join(root, 'src', 'state.ts'), 'utf8');
  const m = text.match(/export const SAVE_VERSION\s*=\s*(\d+)/);
  if (!m) throw new Error('SAVE_VERSION not found in src/state.ts');
  return Number(m[1]);
}

/**
 * DES-53: first 12 hex chars of SHA-256 of path and content of all build files
 * (including index.html and copies of public/), plus source sw/sw.js.
 * Excludes version.json and generated sw.js.
 */
export function computeWebHash(entries) {
  const filtered = entries
    .map((e) => ({ path: e.path.replaceAll('\\', '/'), content: e.content }))
    .filter((e) => e.path !== 'version.json' && e.path !== 'sw.js' && !e.path.endsWith('.map'))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const hash = createHash('sha256');
  for (const e of filtered) {
    hash.update(e.path);
    hash.update('\0');
    hash.update(typeof e.content === 'string' ? Buffer.from(e.content, 'utf8') : e.content);
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 12);
}

/** Collects entries from build bundle items, public directory, and source sw/sw.js. */
export function collectWebEntries(bundleEntries, publicDir, swSourcePath) {
  const byPath = new Map();
  for (const e of bundleEntries) {
    const p = e.path.replaceAll('\\', '/');
    if (p === 'version.json' || p === 'sw.js' || p.endsWith('.map')) continue;
    byPath.set(p, e.content);
  }
  if (publicDir && existsSync(publicDir)) {
    for (const full of walkFiles(publicDir)) {
      const rel = relative(publicDir, full).replaceAll('\\', '/');
      if (rel === 'version.json' || rel === 'sw.js' || rel.endsWith('.map')) continue;
      if (!byPath.has(rel)) {
        byPath.set(rel, readFileSync(full));
      }
    }
  }
  if (swSourcePath && existsSync(swSourcePath)) {
    byPath.set('sw/sw.js', readFileSync(swSourcePath));
  }
  return [...byPath.entries()].map(([path, content]) => ({ path, content }));
}

/** Collects entries from the final built dist directory plus source sw/sw.js (DES-53). */
export function collectDistEntries(distDir, swSourcePath) {
  const entries = [];
  if (existsSync(distDir)) {
    for (const full of walkFiles(distDir)) {
      const rel = relative(distDir, full).replaceAll('\\', '/');
      if (rel === 'version.json' || rel === 'sw.js' || rel.endsWith('.map')) continue;
      entries.push({ path: rel, content: readFileSync(full) });
    }
  }
  if (swSourcePath && existsSync(swSourcePath)) {
    entries.push({ path: 'sw/sw.js', content: readFileSync(swSourcePath) });
  }
  return entries;
}
