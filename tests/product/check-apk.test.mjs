import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  checkApkContents,
  checkApkManifest,
  checkApkSignature,
  EXPECTED_CAPACITOR_CONFIG,
} from '../../scripts/check-apk.mjs';

const testDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(testDir, '../..');
const allowlist = JSON.parse(readFileSync(join(rootDir, 'tests', 'product', 'apk-manifest.json'), 'utf8'));

function baseManifest() {
  return {
    versionCode: 1001,
    minSdkVersion: 26,
    allowBackup: true,
    hasDataExtractionRules: true,
    hasFullBackupContent: true,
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

test('DES-71: clean manifest, contents, and signature pass', () => {
  assert.deepEqual(checkApkManifest(baseManifest(), allowlist, 1001), []);
  assert.deepEqual(checkApkContents(baseContents()), []);
  assert.deepEqual(checkApkSignature(VALID_CERT, VALID_CERT), []);
});

test('DES-71: different signing fingerprint fails', () => {
  const errs = checkApkSignature('b'.repeat(64), VALID_CERT);
  assert.ok(errs.some((e) => /mismatch/i.test(e)));
});

test('DES-71: extra permission or service fails', () => {
  const mPerm = baseManifest();
  mPerm.permissions.push('android.permission.CAMERA');
  assert.ok(checkApkManifest(mPerm, allowlist, 1001).some((e) => /CAMERA/.test(e)));

  const mSvc = baseManifest();
  mSvc.services.push('com.example.EvilService');
  assert.ok(checkApkManifest(mSvc, allowlist, 1001).some((e) => /EvilService/.test(e)));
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

test('DES-71: versionCode differing from release fails', () => {
  const m = baseManifest();
  m.versionCode = 999;
  assert.ok(checkApkManifest(m, allowlist, 1001).some((e) => /versionCode/i.test(e)));
});

test('DES-71: key file inside APK fails', () => {
  const c = baseContents();
  c.apkEntries.push('assets/urban-quest-release.p12');
  assert.ok(checkApkContents(c).some((e) => /Key file/i.test(e)));
});
