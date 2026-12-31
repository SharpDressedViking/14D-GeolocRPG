import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_RETRY_DELAY_MS,
  DEFAULT_TIMEOUT_MS,
  main,
  readPublishedUpdate,
  runPublish,
  runVerifySite,
  sha256Hex,
} from './publish.mjs';

const VALID_SHA = 'a'.repeat(64);
const PUBLISH_SCRIPT = fileURLToPath(new URL('./publish.mjs', import.meta.url));

function makeUpdate(overrides = {}) {
  return {
    release: 1006,
    save: 11,
    web: 'ccc111222333',
    native: 'bbb111222333',
    sha256: VALID_SHA,
    ...overrides,
  };
}

function makeResponse({ status = 200, json, text, body }) {
  const rawText = text !== undefined ? text : json !== undefined ? JSON.stringify(json) : '';
  return {
    status,
    ok: status >= 200 && status < 300,
    async text() {
      return rawText;
    },
    async json() {
      return JSON.parse(rawText);
    },
    async arrayBuffer() {
      return body ?? new Uint8Array(0);
    },
  };
}

function withTempFiles(currentObj, apkBytes = Buffer.from('fake-apk-bytes-v1')) {
  const dir = mkdtempSync(join(tmpdir(), 'uq-publish-test-'));
  const updatePath = join(dir, 'update.json');
  const apkPath = join(dir, 'urban-quest.apk');
  const outputPath = join(dir, 'github_output.txt');
  writeFileSync(
    updatePath,
    typeof currentObj === 'string' ? currentObj : JSON.stringify(currentObj),
    'utf8',
  );
  writeFileSync(apkPath, apkBytes);
  return {
    dir,
    updatePath,
    apkPath,
    outputPath,
    apkBytes,
    readOutput: () => {
      try {
        return readFileSync(outputPath, 'utf8');
      } catch {
        return '';
      }
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

function makeHarness({
  publishedUpdate = { status: 200, json: makeUpdate({ release: 1005, save: 11 }) },
  apkDownloadBytes = null,
  apkStatus = 200,
  pollSequence = null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  pollIntervalMs = 15_000,
} = {}) {
  const apkBuffer = Buffer.from('fake-apk-bytes-v1');
  let clock = 0;
  let uploaded = false;
  let sitePublished = false;
  let updateGets = 0;
  const events = [];
  const slept = [];

  const fetchFn = async (url) => {
    if (url.endsWith('update.json')) {
      updateGets++;
      events.push(`get-update:${updateGets}`);
      if (updateGets === 1) return makeResponse(publishedUpdate);
      if (pollSequence) {
        const idx = Math.min(updateGets - 2, pollSequence.length - 1);
        const item = pollSequence[idx];
        if (item instanceof Error) throw item;
        return makeResponse(item);
      }
      return makeResponse({ status: 200, json: makeUpdate({ release: 1006, save: 11 }) });
    }
    if (url.endsWith('urban-quest.apk')) {
      events.push('get-apk');
      const bytes = apkDownloadBytes ?? apkBuffer;
      return makeResponse({ status: apkStatus, body: bytes });
    }
    return makeResponse({ status: 404 });
  };

  const uploadApk = async () => {
    events.push('upload-apk');
    uploaded = true;
  };
  const publishSite = async () => {
    events.push('publish-site');
    sitePublished = true;
  };
  const sleep = async (ms) => {
    slept.push(ms);
    clock += ms;
  };

  return {
    apkBuffer,
    fetchFn,
    uploadApk,
    publishSite,
    sleep,
    now: () => clock,
    timeoutMs,
    pollIntervalMs,
    state: () => ({ uploaded, sitePublished, updateGets, slept, clock, events }),
  };
}

function runNodeCli(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

async function withLocalServer(handler, fn) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('DES-52 step 1 table: HTTP 200 readable returns its values; HTTP 404 returns 0', async () => {
  const r200 = await readPublishedUpdate('https://example.test/update.json', async () =>
    makeResponse({ status: 200, json: makeUpdate({ release: 1012, save: 12 }) }),
  );
  assert.equal(r200.release, 1012);
  assert.equal(r200.save, 12);

  let calls = 0;
  const r404 = await readPublishedUpdate('https://example.test/update.json', async () => {
    calls++;
    return makeResponse({ status: 404 });
  });
  assert.deepEqual(r404, { release: 0, save: 0 });
  assert.equal(calls, 1);
});

test('DES-52 step 1 table: every unreadable published response retries twice at 10s then fails', async () => {
  const unreadableCases = [
    ['HTTP 500', () => makeResponse({ status: 500, text: 'Internal Server Error' })],
    ['HTTP 503', () => makeResponse({ status: 503, text: 'Service Unavailable' })],
    ['HTTP 201', () => makeResponse({ status: 201, json: makeUpdate() })],
    ['HTTP 200 HTML', () => makeResponse({ status: 200, text: '<html><body>down</body></html>' })],
    ['HTTP 200 empty body', () => makeResponse({ status: 200, text: '' })],
    ['HTTP 200 truncated JSON', () => makeResponse({ status: 200, text: '{"release":1005,' })],
    ['HTTP 200 array JSON', () => makeResponse({ status: 200, json: [] })],
    ['HTTP 200 missing release', () => makeResponse({ status: 200, json: makeUpdate({ release: undefined }) })],
    ['HTTP 200 negative release', () => makeResponse({ status: 200, json: makeUpdate({ release: -1 }) })],
    ['HTTP 200 release as string', () => makeResponse({ status: 200, json: makeUpdate({ release: '1005' }) })],
    ['HTTP 200 save missing', () => makeResponse({ status: 200, json: makeUpdate({ save: undefined }) })],
    ['HTTP 200 save as string', () => makeResponse({ status: 200, json: makeUpdate({ save: '12' }) })],
    ['HTTP 200 save float', () => makeResponse({ status: 200, json: makeUpdate({ save: 12.5 }) })],
    ['HTTP 200 web empty', () => makeResponse({ status: 200, json: makeUpdate({ web: '' }) })],
    ['HTTP 200 native missing', () => makeResponse({ status: 200, json: makeUpdate({ native: undefined }) })],
    ['HTTP 200 sha256 invalid', () => makeResponse({ status: 200, json: makeUpdate({ sha256: 'not-a-sha' }) })],
    ['network error', () => { throw new Error('ECONNRESET'); }],
  ];

  for (const [label, responder] of unreadableCases) {
    let calls = 0;
    const slept = [];
    await assert.rejects(
      () =>
        readPublishedUpdate(
          'https://example.test/update.json',
          async () => {
            calls++;
            return responder();
          },
          {
            sleep: async (ms) => {
              slept.push(ms);
            },
          },
        ),
      /unreadable after 3 attempts/i,
      `case ${label} must fail after 3 attempts`,
    );
    assert.equal(calls, 3, `case ${label} must attempt 3 times`);
    assert.deepEqual(slept, [DEFAULT_RETRY_DELAY_MS, DEFAULT_RETRY_DELAY_MS], `case ${label} must wait 10s between retries`);
  }
});

test('DES-52 step 1 table: timeout > 20s counts as unreadable and retries twice; recovery on retry succeeds', async () => {
  let calls = 0;
  const slept = [];
  await assert.rejects(
    () =>
      readPublishedUpdate(
        'https://example.test/update.json',
        async () => {
          calls++;
          return new Promise(() => {});
        },
        {
          requestTimeoutMs: 20,
          sleep: async (ms) => {
            slept.push(ms);
          },
        },
      ),
    /unreadable after 3 attempts.*timed out/i,
  );
  assert.equal(calls, 3);
  assert.deepEqual(slept, [DEFAULT_RETRY_DELAY_MS, DEFAULT_RETRY_DELAY_MS]);

  let recoveryCalls = 0;
  const recoverySlept = [];
  const recovered = await readPublishedUpdate(
    'https://example.test/update.json',
    async () => {
      recoveryCalls++;
      if (recoveryCalls < 3) return makeResponse({ status: 503 });
      return makeResponse({ status: 200, json: makeUpdate({ release: 1009, save: 12 }) });
    },
    {
      sleep: async (ms) => {
        recoverySlept.push(ms);
      },
    },
  );
  assert.equal(recovered.release, 1009);
  assert.equal(recoveryCalls, 3);
  assert.deepEqual(recoverySlept, [DEFAULT_RETRY_DELAY_MS, DEFAULT_RETRY_DELAY_MS]);
});

test('DES-52 step 1: invalid current update.json fails immediately before any network call', async () => {
  const tmp = withTempFiles(makeUpdate({ save: undefined }));
  try {
    let fetched = false;
    let uploaded = false;
    await assert.rejects(
      () =>
        main([tmp.updatePath, tmp.apkPath, 'pre-site'], {
          fetchFn: async () => {
            fetched = true;
            return makeResponse({ status: 404 });
          },
          uploadApk: async () => {
            uploaded = true;
          },
        }),
      /Invalid current update\.json/i,
    );
    assert.equal(fetched, false);
    assert.equal(uploaded, false);
  } finally {
    tmp.cleanup();
  }
});

test('pre-site mode (release.yml): enforces DES-52 guards, INV-24, upload order, and GITHUB_OUTPUT', async () => {
  // 1. Happy path uploads BEFORE re-download and writes skip=false
  const hOk = makeHarness();
  const tmpOk = withTempFiles(makeUpdate({ release: 1006, save: 11 }), hOk.apkBuffer);
  try {
    await main([tmpOk.updatePath, tmpOk.apkPath, 'pre-site'], {
      ...hOk,
      env: { UPDATE_URL: 'https://example.test/update.json', APK_URL: 'https://example.test/urban-quest.apk', GITHUB_OUTPUT: tmpOk.outputPath },
    });
    assert.equal(hOk.state().uploaded, true);
    assert.equal(tmpOk.readOutput(), 'skip=false\n');
    assert.deepEqual(hOk.state().events, ['get-update:1', 'upload-apk', 'get-apk']);
  } finally {
    tmpOk.cleanup();
  }

  // 2. Older release writes skip=true and never uploads
  const hOlder = makeHarness();
  const tmpOlder = withTempFiles(makeUpdate({ release: 1004, save: 11 }), hOlder.apkBuffer);
  try {
    await main([tmpOlder.updatePath, tmpOlder.apkPath, 'pre-site'], {
      ...hOlder,
      env: { UPDATE_URL: 'https://example.test/update.json', APK_URL: 'https://example.test/urban-quest.apk', GITHUB_OUTPUT: tmpOlder.outputPath },
    });
    assert.equal(hOlder.state().uploaded, false);
    assert.equal(tmpOlder.readOutput(), 'skip=true\n');
  } finally {
    tmpOlder.cleanup();
  }

  // 3. Lower save fails without uploading
  const hSave = makeHarness();
  const tmpSave = withTempFiles(makeUpdate({ release: 1006, save: 10 }), hSave.apkBuffer);
  try {
    await assert.rejects(
      () =>
        main([tmpSave.updatePath, tmpSave.apkPath, 'pre-site'], {
          ...hSave,
          env: { UPDATE_URL: 'https://example.test/update.json', APK_URL: 'https://example.test/urban-quest.apk', GITHUB_OUTPUT: tmpSave.outputPath },
        }),
      /INV-25/i,
    );
    assert.equal(hSave.state().uploaded, false);
  } finally {
    tmpSave.cleanup();
  }

  // 4. native "dev" fails without uploading
  const hDev = makeHarness();
  const tmpDev = withTempFiles(makeUpdate({ release: 1006, save: 11, native: 'dev' }), hDev.apkBuffer);
  try {
    await assert.rejects(
      () =>
        main([tmpDev.updatePath, tmpDev.apkPath, 'pre-site'], {
          ...hDev,
          env: { UPDATE_URL: 'https://example.test/update.json', APK_URL: 'https://example.test/urban-quest.apk', GITHUB_OUTPUT: tmpDev.outputPath },
        }),
      /dev/i,
    );
    assert.equal(hDev.state().uploaded, false);
  } finally {
    tmpDev.cleanup();
  }

  // 5. INV-24 SHA-256 mismatch fails
  const hSha = makeHarness({ apkDownloadBytes: Buffer.from('corrupted-apk-bytes') });
  const tmpSha = withTempFiles(makeUpdate({ release: 1006, save: 11 }), hSha.apkBuffer);
  try {
    await assert.rejects(
      () =>
        main([tmpSha.updatePath, tmpSha.apkPath, 'pre-site'], {
          ...hSha,
          env: { UPDATE_URL: 'https://example.test/update.json', APK_URL: 'https://example.test/urban-quest.apk', GITHUB_OUTPUT: tmpSha.outputPath },
        }),
      /INV-24|SHA-256 mismatch/i,
    );
    assert.equal(hSha.state().uploaded, true);
  } finally {
    tmpSha.cleanup();
  }

  // 6. APK re-download 404 fails
  const hApk404 = makeHarness({ apkStatus: 404 });
  const tmpApk404 = withTempFiles(makeUpdate({ release: 1006, save: 11 }), hApk404.apkBuffer);
  try {
    await assert.rejects(
      () =>
        main([tmpApk404.updatePath, tmpApk404.apkPath, 'pre-site'], {
          ...hApk404,
          env: { UPDATE_URL: 'https://example.test/update.json', APK_URL: 'https://example.test/urban-quest.apk', GITHUB_OUTPUT: tmpApk404.outputPath },
        }),
      /Failed to re-download APK.*404/i,
    );
    assert.equal(hApk404.state().uploaded, true);
  } finally {
    tmpApk404.cleanup();
  }
});

test('verify-site mode (release.yml): tolerates network errors/503/unreadable JSON and stops at 10 minutes', async () => {
  const tmpRecover = withTempFiles(makeUpdate({ release: 1006, save: 11 }));
  try {
    let idx = 0;
    const seq = [
      new Error('ECONNRESET'),
      { status: 503, text: 'busy' },
      { status: 200, text: '<html>502</html>' },
      { status: 200, json: makeUpdate({ release: 1005, save: 11 }) },
      { status: 200, json: makeUpdate({ release: 1006, save: 11 }) },
    ];
    let clock = 0;
    await main([tmpRecover.updatePath, tmpRecover.apkPath, 'verify-site'], {
      env: { UPDATE_URL: 'https://example.test/update.json' },
      fetchFn: async () => {
        const item = seq[Math.min(idx++, seq.length - 1)];
        if (item instanceof Error) throw item;
        return makeResponse(item);
      },
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });
    assert.equal(idx, 5);
    assert.ok(clock < DEFAULT_TIMEOUT_MS);
  } finally {
    tmpRecover.cleanup();
  }

  // Timeout at exactly 10 minutes even on continuous network errors
  let errClock = 0;
  await assert.rejects(
    () =>
      runVerifySite({
        current: makeUpdate({ release: 1006, save: 11 }),
        updateUrl: 'https://example.test/update.json',
        fetchFn: async () => {
          throw new Error('network down');
        },
        now: () => errClock,
        sleep: async (ms) => {
          errClock += ms;
        },
      }),
    /Timed out.*network down/i,
  );
  assert.equal(errClock, 10 * 60 * 1000);
});

test('CLI subprocess: real node scripts/publish.mjs exits non-zero on error and skips older release', async () => {
  await withLocalServer(
    (req, res) => {
      if (req.url === '/update.json') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(makeUpdate({ release: 1010, save: 12 })));
        return;
      }
      res.writeHead(404);
      res.end();
    },
    async (baseUrl) => {
      // Older release -> exit 0, skip=true
      const tmpSkip = withTempFiles(makeUpdate({ release: 1009, save: 12 }));
      try {
        const res = await runNodeCli(
          [PUBLISH_SCRIPT, tmpSkip.updatePath, tmpSkip.apkPath, 'pre-site'],
          { ...process.env, UPDATE_URL: `${baseUrl}/update.json`, GITHUB_OUTPUT: tmpSkip.outputPath },
        );
        assert.equal(res.status, 0, res.stderr);
        assert.equal(tmpSkip.readOutput(), 'skip=true\n');
      } finally {
        tmpSkip.cleanup();
      }

      // Lower save -> exit 1
      const tmpBadSave = withTempFiles(makeUpdate({ release: 1011, save: 11 }));
      try {
        const res = await runNodeCli(
          [PUBLISH_SCRIPT, tmpBadSave.updatePath, tmpBadSave.apkPath, 'pre-site'],
          { ...process.env, UPDATE_URL: `${baseUrl}/update.json`, GITHUB_OUTPUT: tmpBadSave.outputPath },
        );
        assert.equal(res.status, 1);
        assert.match(res.stderr, /INV-25/i);
      } finally {
        tmpBadSave.cleanup();
      }

      // verify-site live -> exit 0
      const tmpLive = withTempFiles(makeUpdate({ release: 1010, save: 12 }));
      try {
        const res = await runNodeCli(
          [PUBLISH_SCRIPT, tmpLive.updatePath, tmpLive.apkPath, 'verify-site'],
          { ...process.env, UPDATE_URL: `${baseUrl}/update.json` },
        );
        assert.equal(res.status, 0, res.stderr);
      } finally {
        tmpLive.cleanup();
      }
    },
  );
});

test('runPublish: happy path, INV-24 blocks site publish, INV-25 guards, and DES-56 rollback', async () => {
  const hOk = makeHarness({
    pollSequence: [
      { status: 200, json: makeUpdate({ release: 1005, save: 11 }) },
      { status: 200, json: makeUpdate({ release: 1006, save: 11 }) },
    ],
  });
  const res = await runPublish({
    ...hOk,
    current: makeUpdate({ release: 1006, save: 11 }),
  });
  assert.equal(res.status, 'published');
  assert.equal(res.apkSha256, sha256Hex(hOk.apkBuffer));
  assert.equal(hOk.state().uploaded, true);
  assert.equal(hOk.state().sitePublished, true);

  const hSha = makeHarness({ apkDownloadBytes: Buffer.from('corrupted-apk-bytes') });
  await assert.rejects(
    () => runPublish({ ...hSha, current: makeUpdate({ release: 1006, save: 11 }) }),
    /INV-24|SHA-256 mismatch/i,
  );
  assert.equal(hSha.state().uploaded, true);
  assert.equal(hSha.state().sitePublished, false);

  const hRbOk = makeHarness({
    publishedUpdate: { status: 200, json: makeUpdate({ release: 1010, save: 12 }) },
    pollSequence: [{ status: 200, json: makeUpdate({ release: 1011, save: 12 }) }],
  });
  const rbOk = await runPublish({
    ...hRbOk,
    current: makeUpdate({ release: 1011, save: 12, web: 'rollback0001' }),
  });
  assert.equal(rbOk.status, 'published');
  assert.equal(hRbOk.state().sitePublished, true);

  const hRbBad = makeHarness({
    publishedUpdate: { status: 200, json: makeUpdate({ release: 1010, save: 12 }) },
  });
  await assert.rejects(
    () =>
      runPublish({
        ...hRbBad,
        current: makeUpdate({ release: 1011, save: 11, web: 'rollback0001' }),
      }),
    /INV-25|save/i,
  );
  assert.equal(hRbBad.state().sitePublished, false);
});
