import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  EXPECTED_CSP,
  checkComponents,
  checkDist,
  checkSavesLevel6,
  readSaveVersion,
} from '../../scripts/check-dist.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('checkDist passes on valid index.html CSP and allowed domains', () => {
  const dir = makeTempDir('uq-dist-ok-');
  try {
    fs.writeFileSync(
      path.join(dir, 'index.html'),
      `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${EXPECTED_CSP}"></head><body></body></html>`,
      'utf8',
    );
    fs.writeFileSync(
      path.join(dir, 'app.js'),
      'const a="https://overpass-api.de"; const b="https://tile.openstreetmap.org"; const c="http://www.w3.org/2000/svg";',
      'utf8',
    );
    assert.deepEqual(checkDist(dir), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkDist fails on extra disallowed domain in every URL form (R4/R-4)', () => {
  const cases = [
    ['https', 'fetch("https://evil.example.com/x")', 'evil.example.com'],
    ['protocol-relative', 'const u = "//evil.example.com/x";', 'evil.example.com'],
    ['wss', 'new WebSocket("wss://evil.example.com/ws")', 'evil.example.com'],
    ['ws', 'new WebSocket("ws://evil.example.com/ws")', 'evil.example.com'],
    ['ipv4', 'fetch("https://1.2.3.4/ping")', '1.2.3.4'],
    ['uppercase', 'fetch("HTTPS://EVIL.EXAMPLE.COM/x")', 'evil.example.com'],
    ['escaped slashes', 'const u = "https:\\/\\/evil.example.com\\/x";', 'evil.example.com'],
    ['userinfo @', 'fetch("https://github.com@evil.example.com/x")', 'evil.example.com'],
    ['accented IDN', 'fetch("https://évil.example.com/x")', 'évil.example.com'],
    ['concatenated', 'const u = "https://" + "evil" + ".example.com";', 'evil.example.com'],
  ];

  for (const [label, snippet, expected] of cases) {
    const dir = makeTempDir('uq-dist-dom-');
    try {
      fs.writeFileSync(
        path.join(dir, 'index.html'),
        `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${EXPECTED_CSP}"></head><body></body></html>`,
        'utf8',
      );
      fs.writeFileSync(path.join(dir, 'app.js'), snippet, 'utf8');
      const errs = checkDist(dir);
      assert.ok(errs.some((e) => e.includes(expected)), `[${label}] Expected error for ${expected}, got: ${errs}`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  // Also detect disallowed domains inside .map and extensionless text files
  for (const fileName of ['app.js.map', 'NOTICE']) {
    const dir = makeTempDir('uq-dist-ext-');
    try {
      fs.writeFileSync(
        path.join(dir, 'index.html'),
        `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${EXPECTED_CSP}"></head><body></body></html>`,
        'utf8',
      );
      fs.writeFileSync(path.join(dir, fileName), 'https://evil-ext.example.com/data', 'utf8');
      const errs = checkDist(dir);
      assert.ok(errs.some((e) => e.includes('evil-ext.example.com')), `[${fileName}] Expected error, got: ${errs}`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('checkDist rejects www.w3.org URLs other than the two DES-24 identifiers', () => {
  const dir = makeTempDir('uq-dist-w3-');
  try {
    fs.writeFileSync(
      path.join(dir, 'index.html'),
      `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${EXPECTED_CSP}"></head><body></body></html>`,
      'utf8',
    );
    fs.writeFileSync(
      path.join(dir, 'app.js'),
      'const ok1="http://www.w3.org/2000/svg"; const ok2="http://www.w3.org/1999/xhtml";',
      'utf8',
    );
    assert.deepEqual(checkDist(dir), []);

    for (const bad of ['https://www.w3.org/2000/svg', 'http://www.w3.org/TR/xml', 'http://www.w3.org/2000/svg/extra']) {
      fs.writeFileSync(path.join(dir, 'app.js'), `const bad="${bad}";`, 'utf8');
      const errs = checkDist(dir);
      assert.ok(errs.some((e) => e.includes('www.w3.org')), `Expected error for ${bad}, got: ${errs}`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkDist fails on missing, different, commented, body, or post-script CSP', () => {
  const dir = makeTempDir('uq-dist-csp-');
  try {
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html><head></head><body></body></html>', 'utf8');
    assert.ok(checkDist(dir).some((e) => e.includes('Missing Content-Security-Policy')));

    fs.writeFileSync(
      path.join(dir, 'index.html'),
      '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="connect-src *"></head><body></body></html>',
      'utf8',
    );
    assert.ok(checkDist(dir).some((e) => e.includes('CSP mismatch')));

    fs.writeFileSync(
      path.join(dir, 'index.html'),
      `<!doctype html><html><head><!-- <meta http-equiv="Content-Security-Policy" content="${EXPECTED_CSP}"> --></head><body></body></html>`,
      'utf8',
    );
    assert.ok(checkDist(dir).some((e) => e.includes('Missing Content-Security-Policy')));

    fs.writeFileSync(
      path.join(dir, 'index.html'),
      `<!doctype html><html><head><script src="a.js"></script><meta http-equiv="Content-Security-Policy" content="${EXPECTED_CSP}"></head><body></body></html>`,
      'utf8',
    );
    assert.ok(checkDist(dir).some((e) => e.includes('after the first <script>')));

    fs.writeFileSync(
      path.join(dir, 'index.html'),
      `<!doctype html><html><head></head><body><meta http-equiv="Content-Security-Policy" content="${EXPECTED_CSP}"></body></html>`,
      'utf8',
    );
    assert.ok(checkDist(dir).some((e) => e.includes('Missing Content-Security-Policy')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkComponents fails on missing component and on unallowed unverified component', () => {
  const dir = makeTempDir('uq-comp-');
  try {
    const npmLockPath = path.join(dir, 'package-lock.json');
    const gradleLockPath = path.join(dir, 'gradle.lockfile');
    const componentsPath = path.join(dir, 'components.json');
    fs.writeFileSync(
      npmLockPath,
      JSON.stringify({
        packages: {
          '': { name: 'app' },
          'node_modules/foo': { version: '1.0.0' },
          'node_modules/bar': { version: '1.0.0', dev: true },
        },
      }),
      'utf8',
    );
    fs.writeFileSync(
      gradleLockPath,
      'com.example:lib:1.0.0=releaseRuntimeClasspath\ncom.google.android.gms:play-services-location:21.4.0=releaseRuntimeClasspath\n',
      'utf8',
    );

    // Missing com.example:lib
    fs.writeFileSync(
      componentsPath,
      JSON.stringify({
        npm: { foo: { behavior: 'none', source: 'local test', date: '2026-12-23' } },
        native: {
          'com.google.android.gms:play-services-location': { behavior: 'unverified', source: 'DES-24', date: '2026-12-23' },
        },
      }),
      'utf8',
    );
    const missingErrs = checkComponents({ npmLockPath, gradleLockPath, componentsPath });
    assert.ok(missingErrs.some((e) => e.includes('com.example:lib')), `Expected missing error, got: ${missingErrs}`);

    // Unallowed unverified on com.example:lib
    fs.writeFileSync(
      componentsPath,
      JSON.stringify({
        npm: { foo: { behavior: 'none', source: 'local test', date: '2026-12-23' } },
        native: {
          'com.example:lib': { behavior: 'unverified', source: 'local test', date: '2026-12-23' },
          'com.google.android.gms:play-services-location': { behavior: 'unverified', source: 'DES-24', date: '2026-12-23' },
        },
      }),
      'utf8',
    );
    const unvErrs = checkComponents({ npmLockPath, gradleLockPath, componentsPath });
    assert.ok(unvErrs.some((e) => e.includes('Unallowed "unverified"') && e.includes('com.example:lib')), `Expected unverified error, got: ${unvErrs}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('readSaveVersion reads SAVE_VERSION from src/state.ts', () => {
  const rootDir = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..');
  assert.ok(readSaveVersion(rootDir) >= 11, 'Expected SAVE_VERSION >= 11 from src/state.ts');
});

test('checkSavesLevel6 fails on modified and deleted published save in push-to-main and pull-request CI clones (R4/R-3)', () => {
  const originDir = makeTempDir('uq-save-origin-');
  const pushClone = makeTempDir('uq-save-push-');
  const prClone = makeTempDir('uq-save-pr-');
  try {
    // Prepare origin repo with two commits on main
    const origSaves = path.join(originDir, 'tests', 'saves');
    fs.mkdirSync(origSaves, { recursive: true });
    fs.writeFileSync(path.join(origSaves, 'v10.json'), '{"version":10}\n', 'utf8');
    fs.writeFileSync(path.join(origSaves, 'v11.json'), '{"version":11}\n', 'utf8');
    execFileSync('git', ['init', '-b', 'main'], { cwd: originDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: originDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: originDir, stdio: 'ignore' });
    execFileSync('git', ['add', '.'], { cwd: originDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: originDir, stdio: 'ignore' });

    // Second commit on main modifies v10.json (simulating a push to main)
    fs.writeFileSync(path.join(origSaves, 'v10.json'), '{"version":10,"tampered":true}\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: originDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'tamper v10'], { cwd: originDir, stdio: 'ignore' });

    // Push-to-main clone: main === HEAD, must compare against HEAD~1
    execFileSync('git', ['clone', originDir, pushClone], { stdio: 'ignore' });
    const pushErrs = checkSavesLevel6({
      repoDir: pushClone,
      savesDir: path.join(pushClone, 'tests', 'saves'),
      saveVersion: 11,
      publishedSave: 10,
      baseRef: 'main',
      env: { CI: 'true', GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/main' },
    });
    assert.ok(pushErrs.some((e) => e.includes('v10.json') && e.includes('modified')), `Expected push modified error, got: ${pushErrs}`);

    // Delete v10.json in push-to-main clone
    fs.unlinkSync(path.join(pushClone, 'tests', 'saves', 'v10.json'));
    const pushDelErrs = checkSavesLevel6({
      repoDir: pushClone,
      savesDir: path.join(pushClone, 'tests', 'saves'),
      saveVersion: 11,
      publishedSave: 10,
      baseRef: 'main',
      env: { CI: 'true', GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/main' },
    });
    assert.ok(pushDelErrs.some((e) => e.includes('v10.json') && e.includes('deleted')), `Expected push deleted error, got: ${pushDelErrs}`);

    // Pull-request clone: reset origin/main back to first commit, PR branch has tampered/deleted v10.json, NO local main branch
    execFileSync('git', ['clone', originDir, prClone], { stdio: 'ignore' });
    execFileSync('git', ['checkout', '-b', 'feature-pr'], { cwd: prClone, stdio: 'ignore' });
    execFileSync('git', ['update-ref', 'refs/remotes/origin/main', 'HEAD~1'], { cwd: prClone, stdio: 'ignore' });
    execFileSync('git', ['branch', '-D', 'main'], { cwd: prClone, stdio: 'ignore' });

    const prErrs = checkSavesLevel6({
      repoDir: prClone,
      savesDir: path.join(prClone, 'tests', 'saves'),
      saveVersion: 11,
      publishedSave: 10,
      baseRef: 'main',
      env: { CI: 'true', GITHUB_EVENT_NAME: 'pull_request', GITHUB_BASE_REF: 'main' },
    });
    assert.ok(prErrs.some((e) => e.includes('v10.json') && e.includes('modified')), `Expected PR modified error, got: ${prErrs}`);

    fs.unlinkSync(path.join(prClone, 'tests', 'saves', 'v10.json'));
    const prDelErrs = checkSavesLevel6({
      repoDir: prClone,
      savesDir: path.join(prClone, 'tests', 'saves'),
      saveVersion: 11,
      publishedSave: 10,
      baseRef: 'main',
      env: { CI: 'true', GITHUB_EVENT_NAME: 'pull_request', GITHUB_BASE_REF: 'main' },
    });
    assert.ok(prDelErrs.some((e) => e.includes('v10.json') && e.includes('deleted')), `Expected PR deleted error, got: ${prDelErrs}`);
  } finally {
    fs.rmSync(originDir, { recursive: true, force: true });
    fs.rmSync(pushClone, { recursive: true, force: true });
    fs.rmSync(prClone, { recursive: true, force: true });
  }
});
