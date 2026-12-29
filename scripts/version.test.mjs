import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { build } from 'vite';
import { filterNativeLines } from './native-hash.mjs';
import { computeRelease, readSaveVersion } from './version.mjs';

const ROOT = process.cwd();

function makeBuildCopy() {
  const dir = mkdtempSync(join(tmpdir(), 'uq-ver-build-'));
  for (const name of ['index.html', 'vite.config.ts', 'tsconfig.json', 'capacitor.config.json', 'package.json', 'src', 'public', 'sw', 'scripts']) {
    cpSync(join(ROOT, name), join(dir, name), { recursive: true });
  }
  symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'junction');
  return dir;
}

async function runRealBuild(dir) {
  await build({
    root: dir,
    configFile: join(dir, 'vite.config.ts'),
    logLevel: 'silent',
    build: { outDir: 'dist', emptyOutDir: true },
  });
  return JSON.parse(readFileSync(join(dir, 'dist', 'version.json'), 'utf8'));
}

describe('version calculation (DES-53)', () => {
  it('computes web hash from real builds and changes on index.html, CSP rule, public/, or sw/sw.js', async () => {
    const dir = makeBuildCopy();
    try {
      const v1 = await runRealBuild(dir);
      assert.deepEqual(Object.keys(v1).sort(), ['native', 'release', 'save', 'web']);
      assert.match(v1.web, /^[0-9a-f]{12}$/);

      // Two identical real builds produce identical web hash
      const v1Repeat = await runRealBuild(dir);
      assert.equal(v1Repeat.web, v1.web, 'two equal real builds must produce identical web hash');

      // Modifying index.html changes web hash
      const indexPath = join(dir, 'index.html');
      const origIndex = readFileSync(indexPath, 'utf8');
      writeFileSync(indexPath, origIndex.replace('</head>', '  <!-- changed -->\n  </head>'));
      const vIndex = await runRealBuild(dir);
      assert.notEqual(vIndex.web, v1.web, 'modifying index.html must change web hash');
      writeFileSync(indexPath, origIndex);

      // Modifying the CSP rule in vite.config.ts changes web hash
      const viteCfgPath = join(dir, 'vite.config.ts');
      const origViteCfg = readFileSync(viteCfgPath, 'utf8');
      writeFileSync(viteCfgPath, origViteCfg.replace('https://tile.openstreetmap.org', 'https://tile.openstreetmap.org https://example.invalid'));
      const vCsp = await runRealBuild(dir);
      assert.notEqual(vCsp.web, v1.web, 'modifying CSP rule in vite.config.ts must change web hash');
      writeFileSync(viteCfgPath, origViteCfg);

      // Modifying a file in public/ changes web hash
      const pubFile = join(dir, 'public', 'logo.png');
      const origPub = readFileSync(pubFile);
      writeFileSync(pubFile, Buffer.concat([origPub, Buffer.from([1, 2, 3])]));
      const vPub = await runRealBuild(dir);
      assert.notEqual(vPub.web, v1.web, 'modifying public/ file must change web hash');
      writeFileSync(pubFile, origPub);

      // Modifying sw/sw.js changes web hash
      const swFile = join(dir, 'sw', 'sw.js');
      const origSw = readFileSync(swFile, 'utf8');
      writeFileSync(swFile, `${origSw}\n// changed\n`);
      const vSw = await runRealBuild(dir);
      assert.notEqual(vSw.web, v1.web, 'modifying sw/sw.js must change web hash');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('dist/version.json contains the four DES-53 fields', () => {
    const p = join(ROOT, 'dist', 'version.json');
    assert.ok(existsSync(p), 'dist/version.json must exist (run npm run build first)');
    const v = JSON.parse(readFileSync(p, 'utf8'));
    assert.deepEqual(Object.keys(v).sort(), ['native', 'release', 'save', 'web']);
    assert.equal(typeof v.release, 'number');
    assert.match(v.web, /^[0-9a-f]{12}$/);
    assert.equal(typeof v.native, 'string');
    assert.equal(v.save, 11);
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
    assert.equal(readSaveVersion(ROOT), 11);
  });
});
