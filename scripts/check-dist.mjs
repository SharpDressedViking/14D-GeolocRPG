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

export const ALLOWED_W3_IDENTIFIERS = new Set([
  'http://www.w3.org/2000/svg',
  'http://www.w3.org/1999/xhtml',
]);

// Only components explicitly named as unverified in DES-24 may use behavior: 'unverified'.
export const ALLOWED_UNVERIFIED = new Set([
  'com.google.android.gms:play-services-location',
]);

const VALID_BEHAVIORS = new Set(['none', 'declared', 'unverified']);
const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.avif', '.bmp',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.wasm', '.zip', '.gz', '.br', '.apk', '.aab', '.pdf', '.mp3', '.ogg', '.wav', '.mp4',
]);
const CSP_META_RE = /<meta\b[^>]*\bhttp-equiv\s*=\s*(?:"Content-Security-Policy"|'Content-Security-Policy'|Content-Security-Policy)[^>]*>/i;
const CSP_CONTENT_RE = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
// Matches scheme://authority (http, https, ws, wss) with optional userinfo and IPv6/IPv4/IDN host.
const SCHEME_URL_RE = /\b(?:https?|wss?):\/\/([^\s"'`<>()[\]{};,]*\[[0-9a-fA-F:]+\]|[^\s"'`<>()\\/;?#]+)/giu;
// Matches protocol-relative //authority (excluding scheme:// already handled above and bare JS comments).
const PROTO_REL_URL_RE = /(?<!:)\/\/([^\s"'`<>()\\/;?#]+@)?((?:\[[0-9a-fA-F:]+\])|(?:[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+))(?::\d+)?(?:[/?#"'\s<>()[\]{};,]|$)/gu;
// Folds simple adjacent JS string concatenations such as 'https://' + 'evil' + '.com' in linear time.
const CONCAT_STR_RE = /(['"`])([^'"`\\\r\n]{1,200})\1\s*\+\s*(['"`])([^'"`\\\r\n]{1,200})\3/g;

function normalizeForUrlScan(text) {
  let out = text.replace(/\\\//g, '/');
  for (let i = 0; i < 4; i++) {
    const next = out.replace(CONCAT_STR_RE, (_m, q1, a, _q2, b) => `${q1}${a}${b}${q1}`);
    if (next === out) break;
    out = next;
  }
  return out;
}

function extractHost(authority) {
  // Strip userinfo (everything up to and including the last '@')
  const atIdx = authority.lastIndexOf('@');
  const hostPort = atIdx >= 0 ? authority.slice(atIdx + 1) : authority;
  if (hostPort.startsWith('[')) {
    const end = hostPort.indexOf(']');
    return (end >= 0 ? hostPort.slice(0, end + 1) : hostPort).toLowerCase();
  }
  return hostPort.replace(/:\d+$/, '').toLowerCase();
}

function isTextFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (BINARY_EXTS.has(ext)) return false;
  const buf = fs.readFileSync(filePath);
  const sample = buf.subarray(0, Math.min(buf.length, 4096));
  return !sample.includes(0);
}

function checkW3Url(rawUrl, relPath, errors) {
  // Extract exact URL up to delimiter for full identifier comparison (DES-24).
  const full = rawUrl.replace(/["'`<>()[\]{};,].*$/, '');
  if (!ALLOWED_W3_IDENTIFIERS.has(full)) {
    errors.push(`Disallowed www.w3.org URL "${full}" in ${relPath} (DES-24)`);
  }
}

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
  const htmlNoComments = html.replace(/<!--[\s\S]*?-->/g, '');
  const headMatch = htmlNoComments.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i);
  const headContent = headMatch ? headMatch[1] : '';
  const cspTagMatch = headContent.match(CSP_META_RE);
  if (!cspTagMatch) {
    errors.push('Missing Content-Security-Policy <meta> inside <head> of dist/index.html (DES-24)');
  } else {
    const firstScriptIdx = headContent.search(/<script\b/i);
    const cspIdx = cspTagMatch.index ?? -1;
    if (firstScriptIdx !== -1 && cspIdx > firstScriptIdx) {
      errors.push('Content-Security-Policy <meta> appears after the first <script> tag in dist/index.html (DES-24)');
    }
    const contentMatch = cspTagMatch[0].match(CSP_CONTENT_RE);
    const cspValue = contentMatch ? (contentMatch[1] ?? contentMatch[2] ?? contentMatch[3] ?? '') : '';
    if (cspValue !== EXPECTED_CSP) {
      errors.push(`CSP mismatch in dist/index.html: got "${cspValue}", expected "${EXPECTED_CSP}" (DES-24)`);
    }
  }

  for (const file of walkFiles(distDir)) {
    if (!isTextFile(file)) continue;
    const relPath = path.relative(distDir, file);
    const rawText = fs.readFileSync(file, 'utf8');
    const text = normalizeForUrlScan(rawText);

    SCHEME_URL_RE.lastIndex = 0;
    let match;
    while ((match = SCHEME_URL_RE.exec(text)) !== null) {
      const authority = match[1];
      const host = extractHost(authority);
      if (!host) continue;
      if (host === 'www.w3.org') {
        const tail = text.slice(match.index, match.index + 80);
        checkW3Url(tail, relPath, errors);
        continue;
      }
      if (!ALLOWED_DOMAINS.has(host)) {
        errors.push(`Disallowed domain "${host}" in ${relPath} (DES-71)`);
      }
    }

    PROTO_REL_URL_RE.lastIndex = 0;
    while ((match = PROTO_REL_URL_RE.exec(text)) !== null) {
      const host = extractHost(match[2]);
      if (!host) continue;
      // Ignore file-extension-like JS/CSS tokens that have no TLD/IP semantics only if needed
      if (host === 'www.w3.org') {
        const fullMatch = text.slice(match.index, match.index + 80).replace(/^[\s"'`(=,:]+/, '');
        checkW3Url(fullMatch, relPath, errors);
        continue;
      }
      if (!ALLOWED_DOMAINS.has(host)) {
        errors.push(`Disallowed domain "${host}" (protocol-relative) in ${relPath} (DES-71)`);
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

function gitRevParse(repoDir, ref) {
  try {
    return execFileSync('git', ['-C', repoDir, 'rev-parse', '--verify', `${ref}^{commit}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

export function resolveSavesBaseRef(repoDir, baseRef, env = process.env) {
  const headSha = gitRevParse(repoDir, 'HEAD');
  const eventName = env.GITHUB_EVENT_NAME || '';
  const ghBaseRef = env.GITHUB_BASE_REF || '';

  // On pull requests, compare against the target base branch.
  if (eventName === 'pull_request' && ghBaseRef) {
    const prCandidates = [`origin/${ghBaseRef}`, ghBaseRef];
    for (const c of prCandidates) {
      if (gitRevParse(repoDir, c)) return c;
    }
  }

  const candidates = [];
  if (baseRef) candidates.push(baseRef);
  if (baseRef === 'main' || !baseRef) {
    candidates.push('origin/main');
  }

  for (const ref of candidates) {
    const sha = gitRevParse(repoDir, ref);
    if (!sha) continue;
    // On a push to main (or when HEAD equals main), compare against the previous commit on main.
    if (sha === headSha) {
      if (gitRevParse(repoDir, 'HEAD~1')) return 'HEAD~1';
      continue;
    }
    return ref;
  }

  if (gitRevParse(repoDir, 'HEAD~1')) return 'HEAD~1';
  return null;
}

/**
 * DES-68 level 6 check: already-published save sample files must not change or be deleted vs baseRef (e.g. 'main').
 * v{SAVE_VERSION}.json may change while publishedSave < saveVersion.
 * @param {{ repoDir: string, savesDir: string, saveVersion: number, publishedSave: number, baseRef?: string, env?: NodeJS.ProcessEnv }} opts
 * @returns {string[]}
 */
export function checkSavesLevel6({ repoDir, savesDir, saveVersion, publishedSave, baseRef = 'main', env = process.env }) {
  const errors = [];
  if (!fs.existsSync(savesDir)) {
    return [`Missing saves directory: ${savesDir}`];
  }
  const resolvedRef = resolveSavesBaseRef(repoDir, baseRef, env);
  if (!resolvedRef) {
    errors.push(`Cannot resolve base commit for DES-68 level 6 comparison (baseRef=${baseRef}, CI=${Boolean(env.CI)})`);
    return errors;
  }

  const relSavesDir = path.relative(repoDir, savesDir).replace(/\\/g, '/');
  let baseFiles = [];
  try {
    const out = execFileSync('git', ['-C', repoDir, 'ls-tree', '--name-only', resolvedRef, `${relSavesDir}/`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    baseFiles = out
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => /^.*\/v\d+\.json$/.test(l))
      .map((l) => path.posix.basename(l))
      .sort();
  } catch {
    baseFiles = [];
  }

  const diskFiles = fs.readdirSync(savesDir).filter((f) => /^v\d+\.json$/.test(f)).sort();
  const allFiles = [...new Set([...baseFiles, ...diskFiles])].sort();

  for (const file of allFiles) {
    const version = Number(file.slice(1, -5));
    const currentPath = path.join(savesDir, file);
    const relPath = path.posix.join(relSavesDir, file);
    let previous = null;
    try {
      previous = execFileSync('git', ['-C', repoDir, 'show', `${resolvedRef}:${relPath}`], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    } catch {
      // Not present in resolvedRef yet (newly added sample file).
      continue;
    }
    const isMutableCurrent = version === saveVersion && publishedSave < saveVersion;
    if (!fs.existsSync(currentPath)) {
      if (!isMutableCurrent) {
        errors.push(`Published save sample "${relPath}" was deleted compared to ${resolvedRef} (DES-68 level 6)`);
      }
      continue;
    }
    if (isMutableCurrent) continue;
    const current = fs.readFileSync(currentPath, 'utf8');
    if (current.replace(/\r\n/g, '\n') !== previous.replace(/\r\n/g, '\n')) {
      errors.push(`Published save sample "${relPath}" was modified compared to ${resolvedRef} (DES-68 level 6)`);
    }
  }
  return errors;
}

export function readSaveVersion(rootDir) {
  const src = fs.readFileSync(path.join(rootDir, 'src', 'state.ts'), 'utf8');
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
