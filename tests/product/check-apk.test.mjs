import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildAllowlistForVariant,
  checkApkContents,
  checkApkManifest,
  checkApkSignature,
  EXPECTED_BACKUP_DOMAINS,
  EXPECTED_CAPACITOR_CONFIG,
  parseBackupRulesXmlTree,
  parseManifestXmlTree,
} from '../../scripts/check-apk.mjs';

const testDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(testDir, '../..');
const allowlist = JSON.parse(readFileSync(join(rootDir, 'tests', 'product', 'apk-manifest.json'), 'utf8'));
const checkApkScript = join(rootDir, 'scripts', 'check-apk.mjs');

function fullBackupRulesFixture() {
  const excludes = EXPECTED_BACKUP_DOMAINS.map((domain) => ({ domain, path: '.' }));
  return {
    dataExtractionRules: { foundContainer: true, excludes: [...excludes] },
    fullBackupContent: { foundContainer: true, excludes: [...excludes] },
  };
}

function baseManifest() {
  return {
    versionCode: 1001,
    minSdkVersion: 26,
    targetSdkVersion: 37,
    allowBackup: true,
    hasDataExtractionRules: true,
    hasFullBackupContent: true,
    dataExtractionRulesResId: '0x7f110001',
    fullBackupContentResId: '0x7f110000',
    permissionMaxSdk: { 'android.permission.WRITE_EXTERNAL_STORAGE': 28 },
    permissions: [...allowlist.permissions],
    services: [...allowlist.services],
    receivers: [...allowlist.receivers],
    providers: [...allowlist.providers],
    initializers: [...allowlist.initializers],
  };
}

function baseContents() {
  return {
    apkEntries: ['AndroidManifest.xml', 'assets/capacitor.config.json', 'assets/public/index.html', 'assets/public/cordova.js'],
    apkPublicHashes: new Map([
      ['index.html', 'aaa'],
      ['cordova.js', 'ccc'],
    ]),
    distHashes: new Map([['index.html', 'aaa']]),
    capacitorConfig: {
      appendUserAgent: EXPECTED_CAPACITOR_CONFIG.appendUserAgent,
      plugins: { CapacitorUpdater: { ...EXPECTED_CAPACITOR_CONFIG.updater } },
    },
    capSyncExtraFiles: allowlist.capSyncExtraFiles,
  };
}

const VALID_CERT = 'a'.repeat(64);
const OTHER_CERT = 'b'.repeat(64);

test('DES-71: clean manifest, contents, and signature pass', () => {
  assert.deepEqual(
    checkApkManifest(baseManifest(), allowlist, 1001, { backupRules: fullBackupRulesFixture(), appLabel: 'Urban Quest' }),
    [],
  );
  assert.deepEqual(checkApkContents(baseContents()), []);
  assert.deepEqual(checkApkSignature([VALID_CERT], VALID_CERT), []);
});

test('DES-71: different signing fingerprint fails', () => {
  const errs = checkApkSignature([OTHER_CERT], VALID_CERT);
  assert.ok(errs.some((e) => /mismatch/i.test(e)));
});

test('DES-71 / R9/R-7: two signers fail even when expected cert is first', () => {
  const errs = checkApkSignature([VALID_CERT, OTHER_CERT], VALID_CERT);
  assert.ok(errs.some((e) => /exactly 1 APK signer.*found 2/i.test(e)));
});

test('DES-71: zero signers fail', () => {
  const errs = checkApkSignature([], VALID_CERT);
  assert.ok(errs.some((e) => /exactly 1 APK signer.*found 0/i.test(e)));
});

test('DES-71: prova signature must differ from DES-54 release cert', () => {
  assert.deepEqual(checkApkSignature([OTHER_CERT], VALID_CERT, { prova: true }), []);
  const errs = checkApkSignature([VALID_CERT], VALID_CERT, { prova: true });
  assert.ok(errs.some((e) => /must not be signed with the DES-54/i.test(e)));
});

test('DES-71: extra permission, service, receiver, provider, or initializer fails', () => {
  const mPerm = baseManifest();
  mPerm.permissions.push('android.permission.CAMERA');
  assert.ok(checkApkManifest(mPerm, allowlist, 1001).some((e) => /CAMERA/.test(e)));

  const mSvc = baseManifest();
  mSvc.services.push('com.example.EvilService');
  assert.ok(checkApkManifest(mSvc, allowlist, 1001).some((e) => /EvilService/.test(e)));

  const mRcv = baseManifest();
  mRcv.receivers.push('com.example.EvilReceiver');
  assert.ok(checkApkManifest(mRcv, allowlist, 1001).some((e) => /EvilReceiver/.test(e)));

  const mPrv = baseManifest();
  mPrv.providers.push('com.example.EvilProvider');
  assert.ok(checkApkManifest(mPrv, allowlist, 1001).some((e) => /EvilProvider/.test(e)));

  const mIni = baseManifest();
  mIni.initializers.push('com.example.EvilInitializer');
  assert.ok(checkApkManifest(mIni, allowlist, 1001).some((e) => /EvilInitializer/.test(e)));
});

test('DES-71: missing component fails', () => {
  const m = baseManifest();
  m.services.pop();
  assert.ok(checkApkManifest(m, allowlist, 1001).some((e) => /Missing service/i.test(e)));
});

test('DES-71 / R9/R-7: uses-permission-sdk-23 is parsed and rejected', () => {
  const xml = `
    N: android=http://schemas.android.com/apk/res/android
      E: manifest (line=2)
        A: android:versionCode(0x0101021b)=1001
        E: uses-permission-sdk-23 (line=5)
          A: android:name(0x01010003)="android.permission.CAMERA"
  `;
  const parsed = parseManifestXmlTree(xml);
  assert.ok(parsed.permissions.includes('android.permission.CAMERA'));
  assert.ok(checkApkManifest(parsed, allowlist, 1001).some((e) => /CAMERA/.test(e)));
});

test('DES-57 / R9/R-7: WRITE_EXTERNAL_STORAGE without maxSdkVersion=28 fails', () => {
  const mMissing = baseManifest();
  mMissing.permissionMaxSdk = {};
  assert.ok(checkApkManifest(mMissing, allowlist, 1001).some((e) => /maxSdkVersion=28/.test(e)));

  const mWrong = baseManifest();
  mWrong.permissionMaxSdk = { 'android.permission.WRITE_EXTERNAL_STORAGE': 29 };
  assert.ok(checkApkManifest(mWrong, allowlist, 1001).some((e) => /maxSdkVersion=28/.test(e)));
});

test('DES-57 / R9/R-7: minSdk != 26 or targetSdk != 37 fails', () => {
  const mMin = baseManifest();
  mMin.minSdkVersion = 27;
  assert.ok(checkApkManifest(mMin, allowlist, 1001).some((e) => /minSdkVersion 26/.test(e)));

  const mTarget = baseManifest();
  mTarget.targetSdkVersion = 36;
  assert.ok(checkApkManifest(mTarget, allowlist, 1001).some((e) => /targetSdkVersion 37/.test(e)));
});

test('DES-57 / R9/R-7: emptied or incomplete backup rules fail', () => {
  const parsedEmpty = parseBackupRulesXmlTree('E: data-extraction-rules (line=1)\n  E: cloud-backup (line=2)', 'cloud-backup');
  assert.equal(parsedEmpty.foundContainer, true);
  assert.deepEqual(parsedEmpty.excludes, []);

  const rules = fullBackupRulesFixture();
  rules.dataExtractionRules = parsedEmpty;
  assert.ok(
    checkApkManifest(baseManifest(), allowlist, 1001, { backupRules: rules }).some((e) =>
      /data_extraction_rules\.xml missing <exclude/.test(e),
    ),
  );

  const rules2 = fullBackupRulesFixture();
  rules2.fullBackupContent.excludes = rules2.fullBackupContent.excludes.slice(1);
  assert.ok(
    checkApkManifest(baseManifest(), allowlist, 1001, { backupRules: rules2 }).some((e) =>
      /backup_rules\.xml missing <exclude domain="root"/.test(e),
    ),
  );
});

test('DES-71: EmojiCompatInitializer present fails', () => {
  const m = baseManifest();
  m.initializers.push('androidx.emoji2.text.EmojiCompatInitializer');
  assert.ok(checkApkManifest(m, allowlist, 1001).some((e) => /EmojiCompatInitializer/.test(e)));
});

test('DES-71: assets/public differing from dist fails', () => {
  const c = baseContents();
  c.apkPublicHashes.set('index.html', 'tampered');
  assert.ok(checkApkContents(c).some((e) => /differs.*index\.html/i.test(e)));
});

test('DES-71: missing or extra file in assets/public fails', () => {
  const cMiss = baseContents();
  cMiss.apkPublicHashes.delete('index.html');
  assert.ok(checkApkContents(cMiss).some((e) => /Missing dist file/i.test(e)));

  const cExtra = baseContents();
  cExtra.apkPublicHashes.set('evil.js', 'bbb');
  assert.ok(checkApkContents(cExtra).some((e) => /Unexpected extra file/i.test(e)));
});

test('DES-71 / R9/R-7: versionCode differing or missing fails', () => {
  const m = baseManifest();
  m.versionCode = 999;
  assert.ok(checkApkManifest(m, allowlist, 1001).some((e) => /versionCode/i.test(e)));

  assert.ok(checkApkManifest(baseManifest(), allowlist, undefined).some((e) => /not provided/i.test(e)));
});

test('DES-71 / R9/R-7: all key file extensions inside APK fail', () => {
  for (const ext of ['.jks', '.keystore', '.p12', '.pfx', '.pem', '.key', '.bks', '.JKS', '.PEM']) {
    const c = baseContents();
    c.apkEntries.push(`assets/secret${ext}`);
    assert.ok(
      checkApkContents(c).some((e) => /Key file/i.test(e)),
      `Expected key file rejection for ${ext}`,
    );
  }
});

test('DES-51 / DES-71: prova variant allowlist rewrites app id suffix and checks app label', () => {
  const provaAllow = buildAllowlistForVariant(allowlist, true);
  assert.ok(
    provaAllow.permissions.includes(
      'io.github.sharpdressedviking.urbanquest.prova.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION',
    ),
  );
  const m = baseManifest();
  m.permissions = m.permissions.map((p) =>
    p.replace('io.github.sharpdressedviking.urbanquest', 'io.github.sharpdressedviking.urbanquest.prova'),
  );
  assert.deepEqual(
    checkApkManifest(m, allowlist, 1001, { prova: true, backupRules: fullBackupRulesFixture(), appLabel: 'Urban Quest prova' }),
    [],
  );
  assert.ok(
    checkApkManifest(m, allowlist, 1001, { prova: true, backupRules: fullBackupRulesFixture(), appLabel: 'Urban Quest' }).some(
      (e) => /Urban Quest prova/.test(e),
    ),
  );
});

test('DES-57: capacitor.config.json mismatch fails', () => {
  const c = baseContents();
  c.capacitorConfig.appendUserAgent = 'OtherApp';
  assert.ok(checkApkContents(c).some((e) => /appendUserAgent/.test(e)));
  c.capacitorConfig.appendUserAgent = 'UrbanQuest';
  c.capacitorConfig.plugins.CapacitorUpdater.autoUpdate = true;
  assert.ok(checkApkContents(c).some((e) => /autoUpdate/.test(e)));
});

test('DES-71 / R9/R-8: check-apk CLI reads real APK when present and fails on missing versionCode or wrong cert', (t) => {
  const provaApk = join(rootDir, 'android', 'app', 'build', 'outputs', 'apk', 'prova', 'app-prova.apk');
  const distDir = join(rootDir, 'dist');
  const certPath = join(rootDir, 'android', 'signing-cert.sha256');
  if (!existsSync(provaApk) || !existsSync(distDir) || !existsSync(certPath)) {
    t.skip('app-prova.apk or dist not built in this environment');
    return;
  }

  // Fails when expected-version-code is omitted
  assert.throws(
    () =>
      execFileSync(
        process.execPath,
        [checkApkScript, '--prova', '--apk', provaApk, '--dist', distDir, '--expected-cert', certPath],
        { encoding: 'utf8', stdio: 'pipe' },
      ),
    (err) => err.status === 1 && /versionCode was not provided/.test(err.stderr || ''),
  );

  // Fails when release check (non-prova) runs on prova APK
  assert.throws(
    () =>
      execFileSync(
        process.execPath,
        [checkApkScript, '--apk', provaApk, '--dist', distDir, '--expected-version-code', '1', '--expected-cert', certPath],
        { encoding: 'utf8', stdio: 'pipe' },
      ),
    (err) => err.status === 1 && /Urban Quest/.test(err.stderr || ''),
  );

  // Fails when APK contains a .pem key file (repacked temp copy)
  const tmp = mkdtempSync(join(tmpdir(), 'uq-apk-test-'));
  try {
    const mutatedApk = join(tmp, 'mutated.apk');
    const py = [
      'import zipfile, sys',
      'with zipfile.ZipFile(sys.argv[1], "r") as zin, zipfile.ZipFile(sys.argv[2], "w") as zout:',
      '    for item in zin.infolist(): zout.writestr(item, zin.read(item.filename))',
      '    zout.writestr("assets/leak.pem", b"dummy")',
    ].join('\n');
    execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', py, provaApk, mutatedApk]);
    writeFileSync(join(tmp, 'dummy.txt'), '');
    assert.throws(
      () =>
        execFileSync(
          process.execPath,
          [
            checkApkScript,
            '--prova',
            '--apk',
            mutatedApk,
            '--dist',
            distDir,
            '--expected-version-code',
            '1',
            '--expected-cert',
            certPath,
          ],
          { encoding: 'utf8', stdio: 'pipe' },
        ),
      (err) => err.status === 1 && /Key file/i.test(err.stderr || err.message || ''),
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
