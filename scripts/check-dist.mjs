import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const EXPECTED_CSP =
  "connect-src 'self' https://overpass.private.coffee https://ovp.dresel.systems https://overpass-api.de https://sharpdressedviking.github.io; img-src 'self' data: blob: https://tile.openstreetmap.org";

export const ALLOWED_DOMAINS = new Set([
  'overpass.private.coffee',
  'ovp.dresel.systems',
  'overpass-api.de',
  'tile.openstreetmap.org',
  'sharpdressedviking.github.io',
  'github.com',
  'www.w3.org',
  'leafletjs.com',
]);

// Only components explicitly named as unverified in DES-24 may use behavior: 'unverified'.
export const ALLOWED_UNVERIFIED = new Set([
  'com.google.android.gms:play-services-location',
]);

const VALID_BEHAVIORS = new Set(['none', 'declared', 'unverified']);
const TEXT_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt', '.xml', '.webmanifest']);
const URL_DOMAIN_RE = /https?:\/\/([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;
const CSP_META_RE = /<meta\s+http-equiv=(?:"Content-Security-Policy"|'Content-Security-Policy')\s+content=(?:"([^"]*)"|'([^']*)')\s*\/?>/i;

function walkFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

/**
 * Checks dist/index.html CSP and all domains referenced in dist/ text files (DES-24, DES-71).
 * @param {string} distDir
 * @returns {string[]}
 */
export function checkDist(distDir) {
  const errors = [];
  const indexHtmlPath = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) {
    errors.push(`Missing dist/index.html at ${indexHtmlPath}`);
    return errors;
  }
  const html = fs.readFileSync(indexHtmlPath, 'utf8');
  const m = html.match(CSP_META_RE);
  const cspValue = m ? (m[1] ?? m[2]) : null;
  if (!m) {
    errors.push('Missing Content-Security-Policy <meta> in dist/index.html (DES-24)');
  } else if (cspValue !== EXPECTED_CSP) {
    errors.push(`CSP mismatch in dist/index.html: got "${cspValue}", expected "${EXPECTED_CSP}" (DES-24)`);
  }

  for (const file of walkFiles(distDir)) {
    const ext = path.extname(file).toLowerCase();
    if (!TEXT_EXTS.has(ext)) continue;
    const text = fs.readFileSync(file, 'utf8');
    URL_DOMAIN_RE.lastIndex = 0;
    let match;
    while ((match = URL_DOMAIN_RE.exec(text)) !== null) {
      const domain = match[1].toLowerCase();
      if (!ALLOWED_DOMAINS.has(domain)) {
        errors.push(`Disallowed domain "${domain}" in ${path.relative(distDir, file)} (DES-71)`);
      }
    }
  }
  return errors;
}

/**
 * Reads all non-dev npm package names from package-lock.json.
 * @param {string} lockPath
 * @returns {string[]}
 */
export function readRuntimeNpmPackages(lockPath) {
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  const names = new Set();
  for (const [key, val] of Object.entries(lock.packages || {})) {
    if (!key || val?.dev) continue;
    names.add(key.split('node_modules/').pop());
  }
  return [...names].sort();
}

/**
 * Reads all group:artifact coordinates from gradle.lockfile.
 * @param {string} lockPath
 * @returns {string[]}
 */
export function readNativeLockPackages(lockPath) {
  const lines = fs.readFileSync(lockPath, 'utf8').split(/\r?\n/);
  const coords = new Set();
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('empty=')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const parts = line.slice(0, eq).split(':');
    if (parts.length >= 2) coords.add(`${parts[0]}:${parts[1]}`);
  }
  return [...coords].sort();
}

/**
 * Validates components.json against package-lock.json and gradle.lockfile (DES-71).
 * @param {{ npmLockPath: string, gradleLockPath: string, componentsPath: string }} opts
 * @returns {string[]}
 */
export function checkComponents({ npmLockPath, gradleLockPath, componentsPath }) {
  const errors = [];
  if (!fs.existsSync(componentsPath)) {
    return [`Missing components inventory at ${componentsPath}`];
  }
  const components = JSON.parse(fs.readFileSync(componentsPath, 'utf8'));
  const npmMap = components.npm || {};
  const nativeMap = components.native || {};

  const checkEntry = (section, id, entry) => {
    if (!entry || typeof entry !== 'object') {
      errors.push(`Missing ${section} component "${id}" in components.json (DES-71)`);
      return;
    }
    if (!VALID_BEHAVIORS.has(entry.behavior)) {
      errors.push(`Invalid behavior "${entry.behavior}" for ${section} component "${id}" (DES-71)`);
    }
    if (entry.behavior === 'unverified' && !ALLOWED_UNVERIFIED.has(id)) {
      errors.push(`Unallowed "unverified" behavior for ${section} component "${id}" (not named in DES-24)`);
    }
    if (typeof entry.source !== 'string' || !entry.source.trim()) {
      errors.push(`Missing source for ${section} component "${id}" in components.json (DES-71)`);
    }
    if (typeof entry.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) {
      errors.push(`Missing or invalid date (YYYY-MM-DD) for ${section} component "${id}" in components.json (DES-71)`);
    }
  };

  for (const pkg of readRuntimeNpmPackages(npmLockPath)) {
    checkEntry('npm', pkg, npmMap[pkg]);
  }
  for (const coord of readNativeLockPackages(gradleLockPath)) {
    checkEntry('native', coord, nativeMap[coord]);
  }
  return errors;
}

/**
 * DES-68 level 6 check: already-published save sample files must not change vs baseRef (e.g. 'main').
 * v{SAVE_VERSION}.json may change while publishedSave < saveVersion.
 * @param {{ repoDir: string, savesDir: string, saveVersion: number, publishedSave: number, baseRef?: string }} opts
 * @returns {string[]}
 */
export function checkSavesLevel6({ repoDir, savesDir, saveVersion, publishedSave, baseRef = 'main' }) {
  const errors = [];
  if (!fs.existsSync(savesDir)) {
    return [`Missing saves directory: ${savesDir}`];
  }
  const files = fs.readdirSync(savesDir).filter((f) => /^v\d+\.json$/.test(f)).sort();
  for (const file of files) {
    const version = Number(file.slice(1, -5));
    const currentPath = path.join(savesDir, file);
    const relPath = path.relative(repoDir, currentPath).replace(/\\/g, '/');
    let previous = null;
    try {
      previous = execFileSync('git', ['-C', repoDir, 'show', `${baseRef}:${relPath}`], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    } catch {
      // Not present in baseRef yet (newly added sample file).
      continue;
    }
    const isMutableCurrent = version === saveVersion && publishedSave < saveVersion;
    if (isMutableCurrent) continue;
    const current = fs.readFileSync(currentPath, 'utf8');
    if (current.replace(/\r\n/g, '\n') !== previous.replace(/\r\n/g, '\n')) {
      errors.push(`Published save sample "${relPath}" was modified compared to ${baseRef} (DES-68 level 6)`);
    }
  }
  return errors;
}

function readSaveVersion(rootDir) {
  const src = fs.readFileSync(path.join(rootDir, 'src', 'saves.ts'), 'utf8');
  const m = src.match(/export const SAVE_VERSION\s*=\s*(\d+)/);
  return m ? Number(m[1]) : 0;
}

function main() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const rootDir = path.resolve(scriptDir, '..');
  const distDir = path.join(rootDir, 'dist');
  const npmLockPath = path.join(rootDir, 'package-lock.json');
  const gradleLockPath = path.join(rootDir, 'android', 'app', 'gradle.lockfile');
  const componentsPath = path.join(rootDir, 'tests', 'product', 'components.json');
  const savesDir = path.join(rootDir, 'tests', 'saves');
  const saveVersion = readSaveVersion(rootDir);

  const errors = [
    ...checkDist(distDir),
    ...checkComponents({ npmLockPath, gradleLockPath, componentsPath }),
    ...checkSavesLevel6({ repoDir: rootDir, savesDir, saveVersion, publishedSave: saveVersion - 1, baseRef: 'main' }),
  ];

  try {
    execFileSync(process.execPath, ['--test', path.join(rootDir, 'tests', 'product', 'workflow.test.mjs')], {
      stdio: 'pipe',
      encoding: 'utf8',
    });
  } catch (err) {
    errors.push(`workflow.test.mjs failed: ${err.stdout || ''}${err.stderr || err.message}`);
  }

  if (errors.length > 0) {
    console.error('check-dist: FAILED');
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }
  console.log('check-dist: OK');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main();
}
