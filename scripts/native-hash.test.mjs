import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { filterNativeLines, nativeHash } from './native-hash.mjs';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(scriptDir, '..');
const nativeHashScript = join(scriptDir, 'native-hash.mjs');
const releaseYmlPath = join(rootDir, '.github', 'workflows', 'release.yml');

function toWslPath(winPath) {
  return winPath.replace(/^([A-Za-z]):\\/, (_, d) => `/mnt/${d.toLowerCase()}/`).replace(/\\/g, '/');
}

function hasWslUbuntu() {
  if (process.platform !== 'win32') return false;
  try {
    const out = execFileSync('wsl', ['-d', 'Ubuntu-24.04', '--', 'node', '-v'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
    }).trim();
    return /^v2[2-9]\.|^v[3-9]\d\./.test(out);
  } catch {
    return false;
  }
}

function hasBash() {
  if (process.platform !== 'win32') return true;
  const r = spawnSync('bash', ['--version'], { stdio: 'ignore' });
  return r.status === 0;
}

function extractNativoCheckScript() {
  const yml = readFileSync(releaseYmlPath, 'utf8');
  const m = yml.match(/- name: Check whether native hash changed\r?\n\s+id: check\r?\n\s+run: \|\r?\n((?: {10}.*\r?\n|\r?\n)+)/);
  assert.ok(m, 'Could not locate "Check whether native hash changed" step in release.yml');
  return m[1]
    .split(/\r?\n/)
    .map((l) => (l.startsWith('          ') ? l.slice(10) : l))
    .join('\n')
    .replaceAll('${{ github.event_name }}', 'push');
}

test('filterNativeLines excludes android/app/src/test and androidTest', () => {
  const raw = [
    '100644 abc 0\tandroid/app/src/main/java/MainActivity.java',
    '100644 def 0\tandroid/app/src/test/java/FooTest.java',
    '100644 ghi 0\tandroid/app/src/androidTest/java/BarTest.java',
    '100644 jkl 0\tcapacitor.config.json',
  ].join('\n');
  const out = filterNativeLines(raw);
  assert.ok(out.includes('MainActivity.java'));
  assert.ok(out.includes('capacitor.config.json'));
  assert.ok(!out.includes('FooTest.java'));
  assert.ok(!out.includes('BarTest.java'));
});

test('DES-53 / R9/R-1: node scripts/native-hash.mjs prints the 12-char hex hash on current OS', () => {
  const expected = nativeHash(rootDir);
  assert.match(expected, /^[0-9a-f]{12}$/);
  const printed = execFileSync(process.execPath, [nativeHashScript], {
    cwd: rootDir,
    encoding: 'utf8',
  }).trim();
  assert.equal(printed, expected);
});

test('DES-53 / R9/R-1: node scripts/native-hash.mjs prints the same hash on Linux (WSL Ubuntu-24.04)', (t) => {
  if (process.platform === 'linux') {
    const expected = nativeHash(rootDir);
    const printed = execFileSync(process.execPath, [nativeHashScript], {
      cwd: rootDir,
      encoding: 'utf8',
    }).trim();
    assert.equal(printed, expected);
    return;
  }
  if (!hasWslUbuntu()) {
    t.skip('WSL Ubuntu-24.04 with Node >= 22.12 is not available');
    return;
  }
  const expected = nativeHash(rootDir);
  const wslRoot = toWslPath(rootDir);
  const printed = execFileSync(
    'wsl',
    ['-d', 'Ubuntu-24.04', '--', 'bash', '-lc', `cd '${wslRoot}' && node scripts/native-hash.mjs`],
    { encoding: 'utf8' },
  ).trim();
  assert.match(printed, /^[0-9a-f]{12}$/);
  assert.equal(printed, expected);
});

test('DES-51 / R9/R-1: nativo check step skips only when published native equals CUR; runs on diff/unreadable; fails on empty CUR', (t) => {
  const runViaWsl = process.platform === 'win32' && hasWslUbuntu();
  if (!runViaWsl && !hasBash()) {
    t.skip('Neither WSL Ubuntu-24.04 nor bash is available');
    return;
  }

  const checkScript = extractNativoCheckScript();
  const cur = nativeHash(rootDir);
  const cases = [
    { name: 'identical native', curlExit: 0, curlBody: JSON.stringify({ native: cur }), expectExit: 0, expectRun: 'false' },
    { name: 'different native', curlExit: 0, curlBody: JSON.stringify({ native: '000000000000' }), expectExit: 0, expectRun: 'true' },
    { name: 'unreachable (curl exit 22)', curlExit: 22, curlBody: '', expectExit: 0, expectRun: 'true' },
    { name: 'HTML with 200', curlExit: 0, curlBody: '<html>502</html>', expectExit: 0, expectRun: 'true' },
    { name: 'JSON missing native', curlExit: 0, curlBody: JSON.stringify({ release: 1012 }), expectExit: 0, expectRun: 'true' },
    { name: 'native is empty string', curlExit: 0, curlBody: JSON.stringify({ native: '' }), expectExit: 0, expectRun: 'true' },
    { name: 'empty CUR from native-hash.mjs', curlExit: 0, curlBody: JSON.stringify({ native: cur }), emptyCur: true, expectExit: 1, expectRun: null },
  ];

  const tmp = mkdtempSync(join(tmpdir(), 'uq-native-check-'));
  try {
    for (const c of cases) {
      const binDir = join(tmp, 'bin');
      rmSync(binDir, { recursive: true, force: true });
      const ghOut = join(tmp, 'gh_out.txt');
      writeFileSync(ghOut, '', 'utf8');

      // Use a small runner script in tmpDir
      const bodyFile = join(tmp, 'curl_body.txt');
      writeFileSync(bodyFile, c.curlBody, 'utf8');

      const runner = join(tmp, 'run_case.sh');
      const fakeCurlBin = runViaWsl ? toWslPath(bodyFile) : bodyFile.replace(/\\/g, '/');
      const ghOutSh = runViaWsl ? toWslPath(ghOut) : ghOut.replace(/\\/g, '/');
      const fakeNodeBlock = c.emptyCur
        ? `node() { if [ "$1" = "scripts/native-hash.mjs" ]; then return 0; fi; command node "$@"; }`
        : '';

      const script = [
        '#!/usr/bin/env bash',
        'set -e',
        `GITHUB_OUTPUT="${ghOutSh}"`,
        'export GITHUB_OUTPUT',
        `curl() { cat "${fakeCurlBin}"; return ${c.curlExit}; }`,
        fakeNodeBlock,
        checkScript,
      ].join('\n');
      writeFileSync(runner, script, 'utf8');
      chmodSync(runner, 0o755);

      let res;
      if (runViaWsl) {
        const wslRoot = toWslPath(rootDir);
        const wslRunner = toWslPath(runner);
        res = spawnSync('wsl', ['-d', 'Ubuntu-24.04', '--', 'bash', '-lc', `cd '${wslRoot}' && bash '${wslRunner}'`], {
          encoding: 'utf8',
        });
      } else {
        res = spawnSync('bash', [runner], { cwd: rootDir, encoding: 'utf8' });
      }
      assert.equal(res.status, c.expectExit, `Case "${c.name}": expected exit ${c.expectExit}, got ${res.status} (${res.stderr})`);
      if (c.expectRun !== null) {
        const out = readFileSync(ghOut, 'utf8').trim();
        assert.equal(out, `run=${c.expectRun}`, `Case "${c.name}": expected run=${c.expectRun}, got "${out}"`);
      }
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
