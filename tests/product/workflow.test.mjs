import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const testDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(testDir, '../..');
const workflowPath = join(rootDir, '.github', 'workflows', 'release.yml');
const gradlePath = join(rootDir, 'android', 'app', 'build.gradle');
const provaStringsPath = join(rootDir, 'android', 'app', 'src', 'prova', 'res', 'values', 'strings.xml');

/**
 * Minimal structural YAML parser covering mappings, sequences, flow lists,
 * quoted/unquoted scalars, booleans/numbers/null, and block scalars (|, |-, >, >-).
 * Rejects unindented syntax errors and ignores YAML comments outside quotes.
 */
function parseYaml(source) {
  // Prefer Python PyYAML when available for full YAML fidelity; fall back to pure JS parser.
  try {
    const out = execFileSync(
      process.platform === 'win32' ? 'python' : 'python3',
      ['-c', 'import json, sys, yaml; print(json.dumps(yaml.safe_load(sys.stdin.read())))'],
      { input: source, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] },
    );
    return JSON.parse(out);
  } catch {
    return parseYamlJs(source);
  }
}

function stripYamlComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) {
      if (inSingle && line[i + 1] === "'") {
        i++;
        continue;
      }
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && line[i - 1] !== '\\') {
      inDouble = !inDouble;
    } else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

function parseScalar(raw) {
  const s = raw.trim();
  if (s === '' || s === 'null' || s === '~') return null;
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (/^-?\d+$/.test(s)) return Number(s);
  if ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"'))) {
    const inner = s.slice(1, -1);
    return s.startsWith("'") ? inner.replaceAll("''", "'") : inner.replaceAll('\\"', '"');
  }
  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map((item) => parseScalar(item));
  }
  if (s === '{}') return {};
  return s;
}

function splitKeyValue(text) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && text[i - 1] !== '\\') inDouble = !inDouble;
    else if (ch === ':' && !inSingle && !inDouble && (i + 1 === text.length || /\s/.test(text[i + 1]))) {
      return [text.slice(0, i).trim(), text.slice(i + 1).trim()];
    }
  }
  return null;
}

function parseYamlJs(source) {
  const lines = source.split(/\r?\n/);
  let idx = 0;

  function skipEmpty() {
    while (idx < lines.length) {
      const stripped = stripYamlComment(lines[idx]).trim();
      if (stripped !== '') break;
      idx++;
    }
  }

  function currentIndent() {
    const line = lines[idx];
    return line.length - line.trimStart().length;
  }

  function readBlockScalar(parentIndent, folded) {
    const collected = [];
    let blockIndent = null;
    while (idx < lines.length) {
      const raw = lines[idx];
      if (raw.trim() === '') {
        collected.push('');
        idx++;
        continue;
      }
      const ind = raw.length - raw.trimStart().length;
      if (ind <= parentIndent) break;
      if (blockIndent === null) blockIndent = ind;
      collected.push(raw.slice(blockIndent));
      idx++;
    }
    while (collected.length > 0 && collected[collected.length - 1] === '') collected.pop();
    return folded ? collected.map((l) => l.trim()).join(' ') : collected.join('\n');
  }

  function parseNode(minIndent) {
    skipEmpty();
    if (idx >= lines.length) return null;
    const ind = currentIndent();
    if (ind < minIndent) return null;
    const first = stripYamlComment(lines[idx]).trim();
    if (first === '-' || first.startsWith('- ')) {
      return parseSeq(ind);
    }
    return parseMap(ind);
  }

  function parseSeq(seqIndent) {
    const arr = [];
    while (idx < lines.length) {
      skipEmpty();
      if (idx >= lines.length) break;
      const ind = currentIndent();
      if (ind < seqIndent) break;
      const content = stripYamlComment(lines[idx]).trim();
      if (content !== '-' && !content.startsWith('- ')) break;
      const rest = content.slice(1).trim();
      idx++;
      if (rest === '') {
        arr.push(parseNode(ind + 1));
        continue;
      }
      const kv = splitKeyValue(rest);
      if (kv) {
        const obj = {};
        const [k, v] = kv;
        if (v === '|' || v === '|-' || v === '>' || v === '>-') {
          obj[k] = readBlockScalar(ind, v.startsWith('>'));
        } else if (v === '') {
          obj[k] = parseNode(ind + 2);
        } else {
          obj[k] = parseScalar(v);
        }
        const itemMapIndent = ind + 2;
        while (idx < lines.length) {
          skipEmpty();
          if (idx >= lines.length) break;
          const nextInd = currentIndent();
          if (nextInd < itemMapIndent) break;
          const nextContent = stripYamlComment(lines[idx]).trim();
          const nkv = splitKeyValue(nextContent);
          if (!nkv) break;
          idx++;
          const [nk, nv] = nkv;
          if (nv === '|' || nv === '|-' || nv === '>' || nv === '>-') {
            obj[nk] = readBlockScalar(nextInd, nv.startsWith('>'));
          } else if (nv === '') {
            obj[nk] = parseNode(nextInd + 1);
          } else {
            obj[nk] = parseScalar(nv);
          }
        }
        arr.push(obj);
      } else {
        arr.push(parseScalar(rest));
      }
    }
    return arr;
  }

  function parseMap(mapIndent) {
    const obj = {};
    while (idx < lines.length) {
      skipEmpty();
      if (idx >= lines.length) break;
      const ind = currentIndent();
      if (ind < mapIndent) break;
      const content = stripYamlComment(lines[idx]).trim();
      if (content === '-' || content.startsWith('- ')) break;
      const kv = splitKeyValue(content);
      assert.ok(kv, `Invalid YAML line ${idx + 1}: ${lines[idx]}`);
      idx++;
      const [k, v] = kv;
      if (v === '|' || v === '|-' || v === '>' || v === '>-') {
        obj[k] = readBlockScalar(ind, v.startsWith('>'));
      } else if (v === '') {
        obj[k] = parseNode(ind + 1);
      } else {
        obj[k] = parseScalar(v);
      }
    }
    return obj;
  }

  return parseNode(0);
}

const rawWorkflow = readFileSync(workflowPath, 'utf8');
const wf = parseYaml(rawWorkflow);
const jobs = wf.jobs || {};

function normalizeExpr(expr) {
  return String(expr ?? '').replace(/\s+/g, ' ').trim();
}

function asArray(v) {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function findStep(job, predicate) {
  const steps = job.steps || [];
  return steps.findIndex(predicate);
}

function runSteps(job) {
  return (job.steps || []).filter((s) => typeof s.run === 'string');
}

function isBlockingRunStep(step) {
  return Boolean(step) && step['continue-on-error'] !== true && !/\|\|\s*true\b/.test(step.run || '');
}

function hasMainOnlyCondition(cond) {
  const s = normalizeExpr(cond);
  return s.includes("github.ref == 'refs/heads/main'") && s.includes("github.event_name != 'pull_request'");
}

function hasNonMainCondition(cond) {
  const s = normalizeExpr(cond);
  return s.includes("github.ref != 'refs/heads/main'") && s.includes("github.event_name == 'pull_request'");
}

test('DES-51: release.yml triggers, job set, dependencies, and concurrency', () => {
  const on = wf.on || wf[true] || {};
  assert.deepEqual(on.push?.branches, ['main']);
  assert.ok('pull_request' in on, 'pull_request trigger must exist');
  assert.ok(!('pull_request_target' in on), 'pull_request_target is forbidden');
  assert.ok('workflow_dispatch' in on, 'workflow_dispatch trigger must exist');

  const expectedJobs = ['regole', 'simulazioni', 'web', 'apk', 'nativo', 'pubblica'];
  assert.deepEqual(Object.keys(jobs).sort(), [...expectedJobs].sort());

  for (const name of expectedJobs) {
    assert.notEqual(jobs[name]['continue-on-error'], true, `Job "${name}" must not have continue-on-error: true`);
  }

  assert.deepEqual(asArray(jobs.regole.needs), []);
  assert.deepEqual(asArray(jobs.simulazioni.needs), []);
  assert.deepEqual(asArray(jobs.web.needs), []);
  assert.deepEqual(asArray(jobs.apk.needs), ['web']);
  assert.deepEqual(asArray(jobs.nativo.needs), ['web']);
  assert.deepEqual([...asArray(jobs.pubblica.needs)].sort(), ['apk', 'nativo', 'regole', 'web']);

  // Concurrency rules (DES-51)
  for (const name of ['regole', 'simulazioni', 'web', 'apk', 'nativo']) {
    assert.equal(jobs[name].concurrency?.['cancel-in-progress'], true, `Job "${name}" must cancel superseded runs`);
  }
  assert.equal(jobs.pubblica.concurrency?.['cancel-in-progress'], false, 'pubblica must never be cancelled midway');
  assert.equal(jobs.pubblica.concurrency?.group, 'release-pubblica', 'pubblica must share one concurrency group');

  // pubblica if condition (DES-51)
  const pubIf = normalizeExpr(jobs.pubblica.if);
  assert.ok(pubIf.startsWith('always() &&'), 'pubblica.if must start with always() &&');
  assert.ok(hasMainOnlyCondition(pubIf), 'pubblica.if must restrict to main and non-PR');
  assert.ok(pubIf.includes("needs.regole.result == 'success'"));
  assert.ok(pubIf.includes("needs.web.result == 'success'"));
  assert.ok(pubIf.includes("needs.apk.result == 'success'"));
  assert.ok(
    pubIf.includes("(needs.nativo.result == 'success' || needs.nativo.result == 'skipped')"),
    'pubblica must require nativo success or skipped',
  );
  // Ensure top-level conjunctions are &&, not ||
  const topLevel = pubIf.replace(/\([^)]*\)/g, '');
  assert.ok(!topLevel.includes('||'), `pubblica.if must not use || at top level: ${pubIf}`);
});

test('DES-51: regole executes check and test without bypass', () => {
  const checkIdx = findStep(jobs.regole, (s) => /^npm run check\b/.test((s.run || '').trim()));
  const testIdx = findStep(jobs.regole, (s) => /^npm test\b/.test((s.run || '').trim()));
  assert.ok(checkIdx >= 0 && isBlockingRunStep(jobs.regole.steps[checkIdx]), 'regole must run blocking npm run check');
  assert.ok(testIdx >= 0 && isBlockingRunStep(jobs.regole.steps[testIdx]), 'regole must run blocking npm test');
});

test('DES-51 / DES-65: simulazioni downloads previous balance.json, runs test:balance, uploads artifact, and summarizes formatted report', () => {
  const sim = jobs.simulazioni;
  assert.equal(sim.permissions?.actions, 'read', 'simulazioni needs actions: read to download previous balance.json');

  const dlIdx = findStep(sim, (s) => /gh run download/.test(s.run || '') && /balance-report/.test(s.run || ''));
  const balIdx = findStep(sim, (s) => /npm run test:balance\b/.test(s.run || ''));
  const upIdx = findStep(
    sim,
    (s) => (s.uses || '').startsWith('actions/upload-artifact@') && s.with?.name === 'balance-report' && s.with?.path === 'balance.json',
  );
  const sumIdx = findStep(sim, (s) => /GITHUB_STEP_SUMMARY/.test(s.run || ''));

  assert.ok(dlIdx >= 0, 'simulazioni must download previous balance-report artifact from main');
  assert.ok(balIdx >= 0 && balIdx > dlIdx, 'previous balance.json must be downloaded before npm run test:balance');
  assert.ok(upIdx >= 0 && upIdx > balIdx, 'simulazioni must upload balance.json after test:balance');
  assert.ok(sumIdx >= 0 && sumIdx > balIdx, 'simulazioni must write summary after test:balance');

  const sumRun = sim.steps[sumIdx].run;
  assert.ok(!/cat\s+balance\.json/.test(sumRun), 'summary must contain formatted report, not raw balance.json');
  assert.ok(/balance-output\.txt|DES-65 Balance Report/.test(sumRun), 'summary must extract DES-65 formatted report');
});

test('INV-23: single dist built once in web, tested (build -> test:tools -> check:dist -> test:ui), uploaded after tests, and reused', () => {
  const web = jobs.web;
  const buildIdx = findStep(web, (s) => /^npm run build\b/.test((s.run || '').trim()));
  const toolsIdx = findStep(web, (s) => /^npm run test:tools\b/.test((s.run || '').trim()));
  const distIdx = findStep(web, (s) => /^npm run check:dist\b/.test((s.run || '').trim()));
  const uiIdx = findStep(web, (s) => /^npm run test:ui\b/.test((s.run || '').trim()));
  const uploadIdx = findStep(
    web,
    (s) => (s.uses || '').startsWith('actions/upload-artifact@') && s.with?.name === 'dist' && s.with?.path === 'dist',
  );

  assert.ok(buildIdx >= 0 && isBlockingRunStep(web.steps[buildIdx]), 'web must run blocking npm run build');
  assert.ok(toolsIdx > buildIdx && isBlockingRunStep(web.steps[toolsIdx]), 'web must run blocking npm run test:tools after build');
  assert.ok(distIdx > buildIdx && isBlockingRunStep(web.steps[distIdx]), 'web must run blocking npm run check:dist after build');
  assert.ok(uiIdx > buildIdx && isBlockingRunStep(web.steps[uiIdx]), 'web must run blocking npm run test:ui after build');
  assert.ok(uploadIdx > toolsIdx && uploadIdx > distIdx && uploadIdx > uiIdx, 'dist must be uploaded only after all web tests');

  // No second build anywhere in any job
  for (const [jobName, job] of Object.entries(jobs)) {
    for (const s of runSteps(job)) {
      if (jobName === 'web' && web.steps.indexOf(s) === buildIdx) continue;
      assert.ok(!/\b(npm run build|vite build)\b/.test(s.run), `Second build forbidden in job "${jobName}": ${s.run}`);
    }
  }
});

test('DES-51 / DES-54 / DES-71: apk job builds & checks release (main) and prova (non-main) from web dist, safely handles keystore', () => {
  const apk = jobs.apk;
  assert.equal(
    normalizeExpr(apk.environment),
    "${{ github.ref == 'refs/heads/main' && github.event_name != 'pull_request' && 'release' || '' }}",
    'apk environment must be release only on main non-PR',
  );

  const dlIdx = findStep(
    apk,
    (s) => (s.uses || '').startsWith('actions/download-artifact@') && s.with?.name === 'dist' && s.with?.path === 'dist',
  );
  const syncIdx = findStep(apk, (s) => /npx cap sync android/.test(s.run || ''));
  const decIdx = findStep(apk, (s) => /ANDROID_KEYSTORE_BASE64/.test(s.env?.ANDROID_KEYSTORE_BASE64 || '') || /base64 -d/.test(s.run || ''));
  const relBuildIdx = findStep(apk, (s) => /assembleRelease\b/.test(s.run || ''));
  const relCheckIdx = findStep(apk, (s) => /npm run check:apk\b/.test(s.run || '') && !/--prova\b/.test(s.run || ''));
  const provaBuildIdx = findStep(apk, (s) => /assembleProva\b/.test(s.run || ''));
  const provaCheckIdx = findStep(apk, (s) => /npm run check:apk\b/.test(s.run || '') && /--prova\b/.test(s.run || ''));
  const rmKeyIdx = findStep(apk, (s) => /rm -f.*urban-quest-release\.p12/.test(s.run || ''));
  const relUpIdx = findStep(
    apk,
    (s) => (s.uses || '').startsWith('actions/upload-artifact@') && s.with?.name === 'urban-quest-apk',
  );
  const provaUpIdx = findStep(
    apk,
    (s) => (s.uses || '').startsWith('actions/upload-artifact@') && s.with?.name === 'urban-quest-prova-apk',
  );

  assert.ok(dlIdx >= 0 && syncIdx > dlIdx, 'apk must download dist before npx cap sync android');
  assert.ok(decIdx >= 0 && hasMainOnlyCondition(apk.steps[decIdx].if), 'keystore decode must be main-only');
  assert.ok(relBuildIdx > syncIdx && hasMainOnlyCondition(apk.steps[relBuildIdx].if), 'assembleRelease must be main-only after cap sync');
  assert.ok(
    relCheckIdx > relBuildIdx && isBlockingRunStep(apk.steps[relCheckIdx]) && hasMainOnlyCondition(apk.steps[relCheckIdx].if),
    'check:apk (release) must run blocking after assembleRelease on main',
  );
  assert.ok(
    /--expected-version-code\b/.test(apk.steps[relCheckIdx].run) && /--expected-cert\b/.test(apk.steps[relCheckIdx].run),
    'check:apk (release) must pass expected-version-code and expected-cert',
  );
  assert.ok(relUpIdx > relCheckIdx && hasMainOnlyCondition(apk.steps[relUpIdx].if), 'release APK uploaded only after check:apk on main');

  assert.ok(provaBuildIdx > syncIdx && hasNonMainCondition(apk.steps[provaBuildIdx].if), 'assembleProva must be non-main / PR');
  assert.ok(
    provaCheckIdx > provaBuildIdx && isBlockingRunStep(apk.steps[provaCheckIdx]) && hasNonMainCondition(apk.steps[provaCheckIdx].if),
    'check:apk --prova must run blocking after assembleProva on PR / non-main',
  );
  assert.ok(
    /--expected-version-code\b/.test(apk.steps[provaCheckIdx].run) && /--expected-cert\b/.test(apk.steps[provaCheckIdx].run),
    'check:apk --prova must pass expected-version-code and expected-cert',
  );
  assert.ok(provaUpIdx > provaCheckIdx && hasNonMainCondition(apk.steps[provaUpIdx].if), 'prova APK uploaded only after check:apk --prova');

  assert.ok(rmKeyIdx >= 0 && apk.steps[rmKeyIdx].if === 'always()', 'temporary keystore must be deleted with if: always()');

  // Secrets isolation (DES-54)
  assert.ok(!JSON.stringify(wf.env || {}).includes('ANDROID_KEYSTORE'), 'keystore secrets must not be in workflow env');
  assert.ok(!rawWorkflow.includes('toJSON(secrets)'), 'must never dump all secrets');
  for (const [jobName, job] of Object.entries(jobs)) {
    const serialized = JSON.stringify(job);
    if (jobName !== 'apk') {
      assert.ok(!serialized.includes('ANDROID_KEYSTORE_BASE64'), `ANDROID_KEYSTORE_BASE64 leaked in ${jobName}`);
      assert.ok(!serialized.includes('ANDROID_KEYSTORE_PASSWORD'), `ANDROID_KEYSTORE_PASSWORD leaked in ${jobName}`);
    }
    for (const s of runSteps(job)) {
      assert.ok(!/(echo|printf).*ANDROID_KEYSTORE_PASSWORD/.test(s.run), `Password printed in ${jobName}`);
    }
    for (const s of job.steps || []) {
      if ((s.uses || '').startsWith('actions/upload-artifact@')) {
        assert.ok(!/\.p12|\.jks|\.keystore|\.pfx/.test(String(s.with?.path || '')), `Key file must never be uploaded as artifact in ${jobName}`);
      }
    }
  }
});

test('DES-51 / DES-72: nativo downloads web dist, syncs android, runs API 26 and 29 default images, and handles unreadable native', () => {
  const nat = jobs.nativo;
  assert.deepEqual(nat.strategy?.matrix?.['api-level'], [26, 29], 'nativo must run on API 26 and 29');

  const checkIdx = findStep(nat, (s) => s.id === 'check');
  const dlIdx = findStep(
    nat,
    (s) => (s.uses || '').startsWith('actions/download-artifact@') && s.with?.name === 'dist' && s.with?.path === 'dist',
  );
  const syncIdx = findStep(nat, (s) => /npx cap sync android/.test(s.run || ''));
  const emuIdx = findStep(nat, (s) => (s.uses || '').startsWith('reactivecircus/android-emulator-runner@'));

  assert.ok(checkIdx >= 0, 'nativo must have check step');
  const checkRun = nat.steps[checkIdx].run;
  assert.match(
    checkRun,
    /if \[ "\$\{\{ github\.event_name \}\}" = "pull_request" \]; then\s+echo "run=true" >> "\$GITHUB_OUTPUT"\s+exit 0\s+fi/,
    'nativo must always set run=true and exit 0 on pull_request',
  );
  assert.ok(/scripts\/native-hash\.mjs/.test(checkRun), 'nativo must invoke scripts/native-hash.mjs');
  assert.match(
    checkRun,
    /if \[ -z "\$CUR" \]; then[\s\S]*?exit 1[\s\S]*?fi/,
    'nativo must fail if native-hash.mjs prints empty output',
  );
  assert.match(
    checkRun,
    /if \[ -z "\$PUB" \] \|\| \[ "\$CUR" != "\$PUB" \]; then\s+echo "run=true" >> "\$GITHUB_OUTPUT"\s+else\s+echo "run=false" >> "\$GITHUB_OUTPUT"\s+fi/,
    'nativo must run when published native is empty/unreadable or differs from CUR',
  );

  assert.ok(dlIdx > checkIdx, 'nativo must download dist from web');
  assert.ok(syncIdx > dlIdx, 'nativo must run npx cap sync android after downloading dist');
  assert.ok(emuIdx > syncIdx, 'nativo must run emulator tests after cap sync');

  const emu = nat.steps[emuIdx];
  assert.equal(emu['continue-on-error'], undefined, 'emulator tests must not have continue-on-error');
  assert.equal(emu.with?.target, 'default', 'emulator images must have no Google services (target: default)');
  assert.match(emu.with?.script || '', /bash scripts\/run-native-tests\.sh \$\{\{ matrix\.api-level \}\}/);
  assert.equal(
    emu.uses,
    'reactivecircus/android-emulator-runner@a421e43855164a8197daf9d8d40fe71c6996bb0d',
    'android-emulator-runner must be pinned to commit SHA a421e43855164a8197daf9d8d40fe71c6996bb0d (v2.38.0)',
  );
});

test('DES-52 / DES-53: pubblica packages zip+update.json, runs pre-site -> deploy -> verify-site in order', () => {
  const pub = jobs.pubblica;
  const dlDistIdx = findStep(
    pub,
    (s) => (s.uses || '').startsWith('actions/download-artifact@') && s.with?.name === 'dist' && s.with?.path === 'dist',
  );
  const pkgIdx = findStep(pub, (s) => /web-bundle\.zip/.test(s.run || '') && /update\.json/.test(s.run || ''));
  const preIdx = findStep(pub, (s) => /node scripts\/publish\.mjs .* pre-site\b/.test(s.run || ''));
  const upPagesIdx = findStep(pub, (s) => (s.uses || '').startsWith('actions/upload-pages-artifact@'));
  const deployIdx = findStep(pub, (s) => (s.uses || '').startsWith('actions/deploy-pages@'));
  const verifyIdx = findStep(pub, (s) => /node scripts\/publish\.mjs .* verify-site\b/.test(s.run || ''));

  assert.ok(dlDistIdx >= 0, 'pubblica must download dist artifact');
  assert.ok(pkgIdx > dlDistIdx, 'pubblica must package web-bundle.zip and update.json from dist');
  const pkgRun = pub.steps[pkgIdx].run;
  assert.ok(/\(cd dist && zip -r \.\.\/site\/web-bundle\.zip \. -x '\.\*' -x '\*\/\.\*'\)/.test(pkgRun), 'web-bundle.zip must be zipped from dist excluding dotfiles');
  assert.ok(/readFileSync\('site\/web-bundle\.zip'\)/.test(pkgRun), 'update.json sha256 must hash site/web-bundle.zip');

  assert.ok(preIdx > pkgIdx && isBlockingRunStep(pub.steps[preIdx]), 'pre-site must run blocking after packaging');
  assert.ok(upPagesIdx > preIdx, 'upload-pages-artifact must run after pre-site');
  assert.ok(deployIdx > upPagesIdx, 'deploy-pages must run after pre-site and upload-pages-artifact');
  assert.ok(verifyIdx > deployIdx && isBlockingRunStep(pub.steps[verifyIdx]), 'verify-site must run blocking after deploy-pages');

  for (const idx of [upPagesIdx, deployIdx, verifyIdx]) {
    assert.ok(
      normalizeExpr(pub.steps[idx].if).includes("steps.presite.outputs.skip != 'true'"),
      `Step ${idx} in pubblica must respect skip output from pre-site`,
    );
  }
  const releaseRun = jobs.apk.steps.find((s) => /APP_VERSION_CODE=/.test(s.run || ''))?.run || '';
  assert.ok(/1000 \+ GITHUB_RUN_NUMBER/.test(releaseRun), 'DES-53 release must equal 1000 + GITHUB_RUN_NUMBER');
});

test('DES-58: Node 24, Java 21 Temurin, npm ci, CAP_TELEMETRY_DISABLED, third-party actions pinned to commit SHA', () => {
  assert.equal(wf.env?.CAP_TELEMETRY_DISABLED, '1', 'CAP_TELEMETRY_DISABLED must be set to "1" at workflow level');

  for (const [jobName, job] of Object.entries(jobs)) {
    const steps = job.steps || [];
    const nodeSteps = steps.filter((s) => (s.uses || '').startsWith('actions/setup-node@'));
    assert.ok(nodeSteps.length >= 1, `Job "${jobName}" must use actions/setup-node`);
    for (const s of nodeSteps) {
      assert.equal(s.with?.['node-version'], '24', `Job "${jobName}" must use Node '24'`);
    }
    const ciSteps = steps.filter((s) => /^npm ci\b/.test((s.run || '').trim()));
    assert.ok(ciSteps.length >= 1, `Job "${jobName}" must run npm ci`);
    for (const s of runSteps(job)) {
      assert.ok(!/\bnpm (install|i)\b/.test(s.run), `Job "${jobName}" must not use npm install/i`);
    }
    for (const s of steps) {
      if ((s.uses || '').startsWith('actions/setup-java@')) {
        assert.equal(s.with?.['java-version'], '21', `Job "${jobName}" must use Java '21'`);
        assert.equal(s.with?.distribution, 'temurin', `Job "${jobName}" must use Temurin Java`);
      }
      if (s.uses) {
        const [action, ref] = s.uses.split('@');
        if (!action.startsWith('actions/')) {
          assert.match(ref || '', /^[0-9a-f]{40}$/, `Third-party action ${action} must be pinned to a 40-char commit SHA`);
        }
      }
    }
  }
  assert.ok(
    jobs.apk.steps.some((s) => (s.uses || '').startsWith('actions/setup-java@')),
    'apk job must configure Java 21 Temurin',
  );
});

test('DES-51: android/app/build.gradle defines prova variant with .prova suffix, debug signing, and own name', () => {
  const gradle = readFileSync(gradlePath, 'utf8');
  assert.match(gradle, /prova\s*\{[\s\S]*?applicationIdSuffix\s+["']\.prova["']/);
  assert.match(gradle, /prova\s*\{[\s\S]*?signingConfig\s+signingConfigs\.debug/);

  const strings = readFileSync(provaStringsPath, 'utf8');
  assert.match(strings, /<string name="app_name">Urban Quest prova<\/string>/);
  assert.match(strings, /<string name="title_activity_main">Urban Quest prova<\/string>/);
});
