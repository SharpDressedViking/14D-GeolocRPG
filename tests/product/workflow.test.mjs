import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const testDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(testDir, '../..');
const workflowPath = join(rootDir, '.github', 'workflows', 'release.yml');
const gradlePath = join(rootDir, 'android', 'app', 'build.gradle');
const provaStringsPath = join(rootDir, 'android', 'app', 'src', 'prova', 'res', 'values', 'strings.xml');

const workflow = readFileSync(workflowPath, 'utf8');

function extractJob(name) {
  const re = new RegExp(`^  ${name}:\\r?\\n([\\s\\S]*?)(?=^  [a-z]+:\\r?\\n|(?![\\s\\S]))`, 'm');
  const m = workflow.match(re);
  assert.ok(m, `Missing job "${name}" in release.yml`);
  return m[1];
}

test('DES-51: release.yml defines all six jobs with expected dependencies and triggers', () => {
  assert.match(workflow, /push:\s*\r?\n\s*branches:\s*\[main\]/);
  assert.match(workflow, /pull_request:/);
  assert.match(workflow, /workflow_dispatch:/);

  for (const name of ['regole', 'simulazioni', 'web', 'apk', 'nativo', 'pubblica']) {
    extractJob(name);
  }

  const apk = extractJob('apk');
  assert.match(apk, /needs:\s*\[web\]/);
  const nativo = extractJob('nativo');
  assert.match(nativo, /needs:\s*\[web\]/);

  const pubblica = extractJob('pubblica');
  assert.match(pubblica, /needs:\s*\[regole,\s*web,\s*apk,\s*nativo\]/);
  assert.doesNotMatch(pubblica, /needs:.*simulazioni/);
  assert.match(pubblica, /needs\.regole\.result == 'success'/);
  assert.match(pubblica, /needs\.web\.result == 'success'/);
  assert.match(pubblica, /needs\.apk\.result == 'success'/);
  assert.match(pubblica, /needs\.nativo\.result == 'success' \|\| needs\.nativo\.result == 'skipped'/);
  assert.match(pubblica, /github\.ref == 'refs\/heads\/main'/);
  assert.match(pubblica, /cancel-in-progress:\s*false/);
});

test('INV-23: single dist built once in web and reused by apk and pubblica', () => {
  const web = extractJob('web');
  assert.equal((workflow.match(/npm run build/g) || []).length, 1);
  assert.match(web, /npm run build/);
  assert.match(web, /npm run check:dist/);
  assert.match(web, /npm run test:ui/);
  assert.match(web, /upload-artifact@/);
  assert.match(web, /name:\s*dist/);

  const apk = extractJob('apk');
  assert.match(apk, /download-artifact@/);
  assert.match(apk, /npx cap sync android/);
  assert.match(apk, /npm run check:apk/);

  const pubblica = extractJob('pubblica');
  assert.match(pubblica, /download-artifact@/);
  assert.match(pubblica, /name:\s*dist/);
});

test('DES-54: signing key secrets are only read inside apk job on main', () => {
  const apk = extractJob('apk');
  assert.match(apk, /ANDROID_KEYSTORE_BASE64/);
  assert.match(apk, /ANDROID_KEYSTORE_PASSWORD/);
  assert.match(apk, /environment:.*'release'/);

  for (const name of ['regole', 'simulazioni', 'web', 'nativo', 'pubblica']) {
    const job = extractJob(name);
    assert.doesNotMatch(job, /ANDROID_KEYSTORE_BASE64/, `Secret leaked in job "${name}"`);
    assert.doesNotMatch(job, /ANDROID_KEYSTORE_PASSWORD/, `Secret leaked in job "${name}"`);
  }
});

test('DES-58: Node 24, Java 21, npm ci, CAP_TELEMETRY_DISABLED, third-party actions pinned to commit SHA', () => {
  assert.match(workflow, /CAP_TELEMETRY_DISABLED:\s*'1'/);
  assert.doesNotMatch(workflow, /npm install\b/);
  assert.match(workflow, /npm ci\b/);

  for (const m of workflow.matchAll(/node-version:\s*'?([^'\r\n]+)'?/g)) {
    assert.equal(m[1].trim(), '24', `Expected Node 24, found ${m[1]}`);
  }
  for (const m of workflow.matchAll(/java-version:\s*'?([^'\r\n]+)'?/g)) {
    assert.equal(m[1].trim(), '21', `Expected Java 21, found ${m[1]}`);
  }

  for (const m of workflow.matchAll(/uses:\s*([^\s@]+)@([^\s#]+)/g)) {
    const [, action, ref] = m;
    if (!action.startsWith('actions/')) {
      assert.match(ref, /^[0-9a-f]{40}$/, `Third-party action ${action} must be pinned to a commit SHA, got ${ref}`);
    }
  }
});

test('DES-51: android/app/build.gradle defines prova variant with .prova suffix, debug signing, and own name', () => {
  const gradle = readFileSync(gradlePath, 'utf8');
  assert.match(gradle, /prova\s*\{[\s\S]*?applicationIdSuffix\s+["']\.prova["']/);
  assert.match(gradle, /prova\s*\{[\s\S]*?signingConfig\s+signingConfigs\.debug/);

  const strings = readFileSync(provaStringsPath, 'utf8');
  assert.match(strings, /<string name="app_name">Urban Quest prova<\/string>/);
  assert.match(strings, /<string name="title_activity_main">Urban Quest prova<\/string>/);
});
