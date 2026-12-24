import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { filterNativeLines } from './native-hash.mjs';
import { collectWebEntries, computeRelease, computeWebHash, readSaveVersion } from './version.mjs';

describe('version calculation (DES-53)', () => {
  it('computes web hash deterministically and changes on index.html, public/, or sw/sw.js', () => {
    const dir = mkdtempSync(join(tmpdir(), 'uq-ver-'));
    try {
      const pubDir = join(dir, 'public');
      const swDir = join(dir, 'sw');
      mkdirSync(pubDir, { recursive: true });
      mkdirSync(swDir, { recursive: true });
      const pubFile = join(pubDir, 'logo.png');
      const swFile = join(swDir, 'sw.js');
      writeFileSync(pubFile, 'LOGO_V1');
      writeFileSync(swFile, 'const VERSION = "__VERSION__";');

      const bundle1 = [
        { path: 'index.html', content: '<html>v1</html>' },
        { path: 'assets/app.js', content: 'console.log(1);' },
      ];
      const h1 = computeWebHash(collectWebEntries(bundle1, pubDir, swFile));
      const h1Repeat = computeWebHash(collectWebEntries(bundle1, pubDir, swFile));
      assert.equal(h1, h1Repeat, 'two equal builds must produce identical web hash');
      assert.match(h1, /^[0-9a-f]{12}$/);

      // Changing version.json or generated sw.js must NOT change web hash
      const hWithExcluded = computeWebHash(
        collectWebEntries([...bundle1, { path: 'version.json', content: '{"release":9}' }, { path: 'sw.js', content: 'gen' }], pubDir, swFile),
      );
      assert.equal(hWithExcluded, h1);

      // Modifying index.html changes web hash
      const hIndex = computeWebHash(
        collectWebEntries([{ path: 'index.html', content: '<html>v2</html>' }, bundle1[1]], pubDir, swFile),
      );
      assert.notEqual(hIndex, h1, 'modifying index.html must change web hash');

      // Modifying a file in public/ changes web hash
      writeFileSync(pubFile, 'LOGO_V2');
      const hPub = computeWebHash(collectWebEntries(bundle1, pubDir, swFile));
      assert.notEqual(hPub, h1, 'modifying public/ file must change web hash');

      // Modifying sw/sw.js changes web hash
      writeFileSync(swFile, 'const VERSION = "__VERSION__"; // changed');
      const hSw = computeWebHash(collectWebEntries(bundle1, pubDir, swFile));
      assert.notEqual(hSw, hPub, 'modifying sw/sw.js must change web hash');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('excludes android/app/src/androidTest/ and android/app/src/test/ from native hash input', () => {
    const base = [
      '100644 abc1 0\tcapacitor.config.json',
      '100644 abc2 0\tandroid/app/src/main/java/MainActivity.java',
    ].join('\n');
    const withTests = [
      base,
      '100644 abc3 0\tandroid/app/src/androidTest/java/BackupFileTest.java',
      '100644 abc4 0\tandroid/app/src/test/java/UnitTest.java',
    ].join('\n');
    assert.equal(filterNativeLines(withTests), base);
  });

  it('computes release as 0 outside CI and 1000 + GITHUB_RUN_NUMBER in CI', () => {
    assert.equal(computeRelease({}), 0);
    assert.equal(computeRelease({ GITHUB_RUN_NUMBER: '' }), 0);
    assert.equal(computeRelease({ GITHUB_RUN_NUMBER: '7' }), 1007);
  });

  it('reads SAVE_VERSION from src/state.ts', () => {
    assert.equal(readSaveVersion(process.cwd()), 11);
  });
});
