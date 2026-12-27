import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const SCRIPT = resolve(import.meta.dirname, 'check-static.mjs');

function makeTempTree(files, initGit = false) {
  const dir = mkdtempSync(join(tmpdir(), 'uq-check-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(resolve(full, '..'), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  if (initGit) {
    execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  }
  return dir;
}

function runCheck(dir) {
  return spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
}

test('clean tree passes with exit code 0', () => {
  const dir = makeTempTree({
    'src/util.ts': 'export const add = (a: number, b: number) => a + b;\n',
    'src/state.ts': "import { add } from './util';\nexport const x = add(1, 2);\n",
    'src/storage.ts': 'export const read = (k: string) => localStorage.getItem(k);\n',
  });
  try {
    const r = runCheck(dir);
    assert.equal(r.status, 0, r.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('unparseable file fails with error', () => {
  const dir = makeTempTree({ 'src/util.ts': 'export const = ;' });
  try {
    const r = runCheck(dir);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /PARSE/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('S1 catches upward layer import and unlisted file', () => {
  const dir = makeTempTree({
    'src/util.ts': "import { foo } from './state';\nexport const x = foo;\n",
    'src/state.ts': 'export const foo = 1;\n',
    'src/rogue.ts': 'export const y = 2;\n',
  });
  try {
    const r = runCheck(dir);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /S1/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('S2 catches localStorage outside storage.ts and urbanrpg.save write outside saves.ts', () => {
  const dir = makeTempTree({
    'src/main.ts': "localStorage.getItem('x');\nstorage.set('urbanrpg.save', '{}');\n",
  });
  try {
    const r = runCheck(dir);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /S2/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('S3 catches DOM and await in layer 2', () => {
  const dir = makeTempTree({
    'src/state.ts': 'export async function f() { return await Promise.resolve(document.title); }\n',
  });
  try {
    const r = runCheck(dir);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /S3/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('S4 catches disallowed URL and fetch outside overpass.ts/update.ts', () => {
  const dir = makeTempTree({
    'src/main.ts': "fetch('https://evil.example.com/api');\n",
  });
  try {
    const r = runCheck(dir);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /S4/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('S5 catches innerHTML outside ui/map.ts', () => {
  const dir = makeTempTree({
    'src/ui/hud.ts': 'export function draw(el: HTMLElement) { el.innerHTML = "x"; }\n',
  });
  try {
    const r = runCheck(dir);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /S5/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('S6 catches tracked keystore and hardcoded password', () => {
  const dir = makeTempTree({
    'android/secret.jks': 'fake',
    'android/app/build.gradle': 'storePassword "hunter2"\n',
  }, true);
  try {
    const r = runCheck(dir);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /S6/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('S7 catches outcome assignment outside combat.ts and settle call outside app.ts', () => {
  const dir = makeTempTree({
    'src/main.ts': 'const b = { outcome: "" }; b.outcome = "win"; settle();\n',
  });
  try {
    const r = runCheck(dir);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /S7/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('S8 catches extra export in build.ts and data/builds.ts import outside build.ts', () => {
  const dir = makeTempTree({
    'src/data/builds.ts': 'export const BUILDS = {};\n',
    'src/build.ts': 'export function secretHelper() {}\n',
    'src/main.ts': "import { BUILDS } from './data/builds';\nconsole.log(BUILDS);\n",
  });
  try {
    const r = runCheck(dir);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /S8/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
