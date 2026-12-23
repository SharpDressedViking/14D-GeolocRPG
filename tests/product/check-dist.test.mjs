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
      'const a="https://overpass-api.de"; const b="https://tile.openstreetmap.org"; const c="https://www.w3.org/2000/svg";',
      'utf8',
    );
    assert.deepEqual(checkDist(dir), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkDist fails on extra disallowed domain', () => {
  const dir = makeTempDir('uq-dist-dom-');
  try {
    fs.writeFileSync(
      path.join(dir, 'index.html'),
      `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${EXPECTED_CSP}"></head><body></body></html>`,
      'utf8',
    );
    fs.writeFileSync(path.join(dir, 'app.js'), 'fetch("https://evil.example.com/x")', 'utf8');
    const errs = checkDist(dir);
    assert.ok(errs.some((e) => e.includes('evil.example.com')), `Expected error for evil.example.com, got: ${errs}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkDist fails on missing or different CSP', () => {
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

test('checkSavesLevel6 fails when a published save sample is modified compared to main', () => {
  const repoDir = makeTempDir('uq-save-l6-');
  try {
    const savesDir = path.join(repoDir, 'tests', 'saves');
    fs.mkdirSync(savesDir, { recursive: true });
    fs.writeFileSync(path.join(savesDir, 'v10.json'), '{"version":10}\n', 'utf8');
    fs.writeFileSync(path.join(savesDir, 'v11.json'), '{"version":11}\n', 'utf8');

    execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir, stdio: 'ignore' });

    // Unchanged passes
    assert.deepEqual(checkSavesLevel6({ repoDir, savesDir, saveVersion: 11, publishedSave: 10, baseRef: 'main' }), []);

    // Modifying current v11 while publishedSave < 11 is allowed
    fs.writeFileSync(path.join(savesDir, 'v11.json'), '{"version":11,"updated":true}\n', 'utf8');
    assert.deepEqual(checkSavesLevel6({ repoDir, savesDir, saveVersion: 11, publishedSave: 10, baseRef: 'main' }), []);

    // Modifying published v10 fails
    fs.writeFileSync(path.join(savesDir, 'v10.json'), '{"version":10,"tampered":true}\n', 'utf8');
    const errs = checkSavesLevel6({ repoDir, savesDir, saveVersion: 11, publishedSave: 10, baseRef: 'main' });
    assert.ok(errs.some((e) => e.includes('v10.json') && e.includes('DES-68 level 6')), `Expected level 6 error, got: ${errs}`);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});
