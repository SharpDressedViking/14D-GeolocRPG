import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';

const SCRIPT = resolve(import.meta.dirname, 'check-static.mjs');

const BASE_FILES = {
  'src/util.ts': 'export const a = 1;\n',
  'src/state.ts': "import { a } from './util';\nexport const x = a;\n",
};

function makeTempTree(files, initGit = false) {
  const dir = mkdtempSync(join(tmpdir(), 'uq-check-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  if (initGit) {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  }
  return dir;
}

function runCheck(dir) {
  return spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
}

test('clean tree passes with exit code 0', () => {
  const dir = makeTempTree({
    ...BASE_FILES,
    'src/storage.ts': 'export const read = (k: string) => localStorage.getItem(k);\n',
    'src/ui/map.ts': "import L from 'leaflet';\nexport const f = () => L.divIcon({ html: '<div>ok</div>' });\n",
  });
  try {
    const r = runCheck(dir);
    assert.equal(r.status, 0, r.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('allows exact http://www.w3.org/2000/svg identifier in src and sw.js (DES-24)', () => {
  const dir = makeTempTree({
    ...BASE_FILES,
    'src/app.ts': "export const NS = 'http://www.w3.org/2000/svg';\n",
    'sw/sw.js': "const svg = '<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>';\n",
  });
  try {
    const r = runCheck(dir);
    assert.equal(r.status, 0, r.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const PK = 'PRIVATE' + ' KEY';

const CASES = [
  // PARSE
  ['PARSE', 'syntax error', { 'src/app.ts': 'const = ;' }],

  // S1 Strati
  ['S1', 'import upward', { 'src/util.ts': "import { x } from './state';\nexport const a = x;\n", 'src/state.ts': 'export const x = 1;\n' }],
  ['S1', 'unlisted .ts', { 'src/rogue.ts': 'export const y = 1;\n' }],
  ['S1', 'unlisted .js', { 'src/rogue.js': 'export const y = 1;\n' }],
  ['S1', 'disallowed cycle', { 'src/quests.ts': "import { r } from './rest';\nexport const q = () => r;\n", 'src/rest.ts': "import { q } from './quests';\nexport const r = () => q;\n" }],
  ['S1', 're-export upward', { 'src/util.ts': "export { x } from './storage';\n", 'src/storage.ts': 'export const x = 1;\n' }],
  ['S1', 'export * upward', { 'src/util.ts': "export * from './storage';\n", 'src/storage.ts': 'export const x = 1;\n' }],
  ['S1', 'dynamic import upward', { 'src/util.ts': "export const f = () => import('./storage');\n", 'src/storage.ts': 'export const x = 1;\n' }],

  // S2 Archivio
  ['S2', 'localStorage direct', { 'src/app.ts': "localStorage.getItem('x');\n" }],
  ['S2', 'window.localStorage', { 'src/app.ts': "window.localStorage.setItem('x', '1');\n" }],
  ['S2', 'globalThis.localStorage', { 'src/app.ts': "globalThis.localStorage.setItem('x', '1');\n" }],
  ['S2', 'save key literal', { 'src/app.ts': "import * as storage from './storage';\nstorage.set('urbanrpg.save', '{}');\n", 'src/storage.ts': 'export const set = (k: string, v: string) => v;\n' }],
  ['S2', 'save key via const', { 'src/app.ts': "import * as storage from './storage';\nconst K = 'urbanrpg.save';\nstorage.set(K, '{}');\n", 'src/storage.ts': 'export const set = (k: string, v: string) => v;\n' }],
  ['S2', 'save key, named import', { 'src/app.ts': "import { set } from './storage';\nset('urbanrpg.save', '{}');\n", 'src/storage.ts': 'export const set = (k: string, v: string) => v;\n' }],

  // S3 Regole pure
  ['S3', 'document', { 'src/state.ts': 'export const f = () => document.title;\n' }],
  ['S3', 'globalThis.document', { 'src/state.ts': 'export const f = () => (globalThis as any).document.title;\n' }],
  ['S3', 'await', { 'src/state.ts': 'export const f = async () => { await 0; };\n' }],
  ['S3', 'for await', { 'src/state.ts': 'export const f = async (g: any) => { for await (const x of g) x; };\n' }],
  ['S3', 'import leaflet', { 'src/state.ts': "import L from 'leaflet';\nexport const f = L;\n" }],
  ['S3', 'dynamic import capacitor', { 'src/state.ts': "export const f = () => import('@capacitor/core');\n" }],

  // S4 Rete
  ['S4', 'fetch direct', { 'src/app.ts': "fetch('./x');\n" }],
  ['S4', 'window.fetch', { 'src/app.ts': "window.fetch('./x');\n" }],
  ['S4', 'globalThis.fetch', { 'src/app.ts': "globalThis.fetch('./x');\n" }],
  ['S4', 'navigator.sendBeacon', { 'src/app.ts': "navigator.sendBeacon('./x', 'd');\n" }],
  ['S4', 'new XMLHttpRequest', { 'src/app.ts': 'new XMLHttpRequest();\n' }],
  ['S4', 'new window.WebSocket wss', { 'src/app.ts': "new (window as any).WebSocket('wss://evil.example.com');\n" }],
  ['S4', 'bad URL in src', { 'src/app.ts': "export const u = 'https://evil.example.com/a';\n" }],
  ['S4', 'bad URL in sw.js', { 'sw/sw.js': "fetch('https://evil.example.com/a');\n" }],
  ['S4', 'www.w3.org non-identifier in sw.js', { 'sw/sw.js': "fetch('https://www.w3.org/a');\n" }],
  ['S4', 'www.w3.org SVG identifier passed to fetch in sw.js', { 'sw/sw.js': "fetch('http://www.w3.org/2000/svg');\n" }],
  ['S4', 'www.w3.org SVG identifier passed to Request in src', { 'src/app.ts': "export const r = new Request('http://www.w3.org/2000/svg');\n" }],

  // S5 HTML
  ['S5', 'innerHTML', { 'src/ui/hud.ts': "export const f = (e: any) => { e.innerHTML = 'x'; };\n" }],
  ['S5', "computed ['innerHTML']", { 'src/ui/hud.ts': "export const f = (e: any) => { e['innerHTML'] = 'x'; };\n" }],
  ['S5', 'document.write', { 'src/ui/hud.ts': "export const f = () => document.write('x');\n" }],
  ['S5', 'divIcon html inline', { 'src/ui/hud.ts': "import L from 'leaflet';\nexport const f = (n: string) => L.divIcon({ html: n });\n" }],
  ['S5', 'divIcon html via variable', { 'src/ui/hud.ts': "import L from 'leaflet';\nexport const f = (n: string) => { const o = { html: n }; return L.divIcon(o); };\n" }],
  ['S5', 'ui/map.ts inserts player text', { 'src/ui/map.ts': 'export const f = (e: any, p: { name: string }) => { e.innerHTML = p.name; };\n' }],
  ['S5', 'ui/map.ts divIcon place name', { 'src/ui/map.ts': "import L from 'leaflet';\nexport const f = (p: { name: string }) => L.divIcon({ html: `<b>${p.name}</b>` });\n" }],

  // S6 Segreti
  ['S6', 'tracked jks', { 'a.jks': 'x' }, true],
  ['S6', 'tracked pem', { 'a.pem': 'x' }, true],
  ['S6', 'Gradle storePassword "x" (Groovy call)', { 'android/app/build.gradle': 'storePassword "hunter2"\n' }],
  ['S6', "Gradle keyPassword 'x' (Groovy call)", { 'android/app/build.gradle': "keyPassword 'hunter2'\n" }],
  ['S6', 'Gradle storePassword = "x"', { 'android/app/build.gradle': 'storePassword = "hunter2"\n' }],
  ['S6', 'workflow env password', { '.github/workflows/r.yml': 'env:\n  ANDROID_KEYSTORE_PASSWORD: hunter2\n' }],
  ['S6', 'workflow keytool -storepass', { '.github/workflows/r.yml': 'run: keytool -storepass hunter2\n' }],
  ['S6', 'key marker in src', { 'src/app.ts': `export const k = '-----BEGIN ${PK}-----';\n` }],
  ['S6', 'key marker in tracked docs/x.txt', { 'docs/x.txt': `-----BEGIN ${PK}-----\n` }, true],
  ['S6', 'key marker in tracked scripts/x.mjs', { 'scripts/x.mjs': `const k = '-----BEGIN ${PK}-----';\n` }, true],

  // S7 Risultato
  ['S7', 'outcome assign', { 'src/app.ts': "const b: any = {}; b.outcome = 'win';\n" }],
  ['S7', 'settle in main', { 'src/main.ts': "import { settle } from './outcome';\nsettle();\n", 'src/outcome.ts': 'export const settle = () => 1;\n' }],
  ['S7', 'settle via namespace', { 'src/main.ts': "import * as o from './outcome';\no.settle();\n", 'src/outcome.ts': 'export const settle = () => 1;\n' }],
  ['S7', 'settle via alias', { 'src/main.ts': "import { settle as z } from './outcome';\nz();\n", 'src/outcome.ts': 'export const settle = () => 1;\n' }],

  // S8 Build nascosta
  ['S8', 'extra export', { 'src/build.ts': 'export function extra() {}\n' }],
  ['S8', 'export * from build.ts', { 'src/build.ts': "export * from './data/builds';\n", 'src/data/builds.ts': 'export const B = 1;\n' }],
  ['S8', 'import data/builds', { 'src/app.ts': "import { B } from './data/builds';\nB;\n", 'src/data/builds.ts': 'export const B = 1;\n' }],
  ['S8', 're-export data/builds', { 'src/app.ts': "export { B } from './data/builds';\n", 'src/data/builds.ts': 'export const B = 1;\n' }],

  // S9 WebView minimo
  ['S9', 'index.html version differs from vite build.target', {
    'index.html': '<!doctype html><html><body><div id="old-webview"></div><script>if (ver < 86) { window.oldWebView = true; }</script></body></html>\n',
    'vite.config.ts': "export default { build: { target: 'chrome87' } };\n",
  }],
  ['S9', 'index.html missing WebView comparison', {
    'index.html': '<!doctype html><html><body><div id="old-webview"></div></body></html>\n',
    'vite.config.ts': "export default { build: { target: 'chrome87' } };\n",
  }],
  ['S9', 'vite.config.ts missing chrome target', {
    'index.html': '<!doctype html><html><body><div id="old-webview"></div><script>if (ver < 87) { window.oldWebView = true; }</script></body></html>\n',
    'vite.config.ts': "export default { build: { target: 'es2020' } };\n",
  }],

  // DES-21 Proprietà dello stato (R5/R-3)
  ['DES-21', 'alias write to campaign', { 'src/walk.ts': 'export const f = (s: any) => { const c = s.campaign; c.step = 3; };\n' }],
  ['DES-21', 'destructuring write to campaign', { 'src/walk.ts': 'export const f = (s: any) => { const { campaign } = s; campaign.step = 3; };\n' }],
  ['DES-21', 'array push on campaign.visited', { 'src/walk.ts': "export const f = (s: any) => { s.campaign.visited.push('guild'); };\n" }],
  ['DES-21', 'Object.assign on campaign', { 'src/walk.ts': 'export const f = (s: any) => { Object.assign(s.campaign, { step: 3 }); };\n' }],
  ['DES-21', 'computed key on campaign', { 'src/walk.ts': "export const f = (s: any) => { s.campaign['step'] = 3; };\n" }],
  ['DES-21', 'callback alias on tutorial', { 'src/walk.ts': 'export const f = (s: any) => { [s.tutorial].forEach((t) => { t.done = true; }); };\n' }],
  ['DES-21', 'write in ui/journal.ts', { 'src/ui/journal.ts': 'export const f = (s: any) => { s.journal.finds = 0; };\n' }],
  ['DES-21', 'write in ui/guide.ts', { 'src/ui/guide.ts': 'export const f = (s: any) => { s.tutorial.done = true; };\n' }],
  ['DES-21', 'write in data/campaign.ts', { 'src/data/campaign.ts': 'export const f = (s: any) => { s.campaign.step = 3; };\n' }],
  ['DES-21', 'journal.ts writing s.campaign', { 'src/journal.ts': 'export const f = (s: any) => { s.campaign.step = 3; };\n' }],
];

for (const [rule, name, files, initGit] of CASES) {
  test(`${rule}: catches ${name}`, () => {
    const dir = makeTempTree({ ...BASE_FILES, ...files }, Boolean(initGit));
    try {
      const r = runCheck(dir);
      assert.notEqual(r.status, 0, `Expected non-zero exit for ${rule}: ${name}`);
      assert.match(r.stderr, new RegExp(`^${rule}:`, 'm'), `Expected ${rule}: in stderr, got: ${r.stderr}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
