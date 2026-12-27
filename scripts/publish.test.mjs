import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_TIMEOUT_MS, readPublishedUpdate, runPublish, sha256Hex } from './publish.mjs';

function makeResponse({ status = 200, json, body }) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async json() {
      if (json !== undefined) return json;
      throw new Error('invalid json');
    },
    async arrayBuffer() {
      return body ?? new Uint8Array(0);
    },
  };
}

function makeHarness({
  publishedUpdate = { status: 200, json: { release: 1005, save: 11, web: 'aaa', native: 'bbb' } },
  apkDownloadBytes = null,
  pollSequence = null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  pollIntervalMs = 15_000,
} = {}) {
  const apkBuffer = Buffer.from('fake-apk-bytes-v1');
  let clock = 0;
  let uploaded = false;
  let sitePublished = false;
  let updateGets = 0;
  const slept = [];

  const fetchFn = async (url) => {
    if (url.endsWith('update.json')) {
      updateGets++;
      if (updateGets === 1) return makeResponse(publishedUpdate);
      if (pollSequence) {
        const idx = Math.min(updateGets - 2, pollSequence.length - 1);
        return makeResponse(pollSequence[idx]);
      }
      return makeResponse({ status: 200, json: { release: 1006, save: 11 } });
    }
    if (url.endsWith('urban-quest.apk')) {
      const bytes = apkDownloadBytes ?? apkBuffer;
      return makeResponse({ status: 200, body: bytes });
    }
    return makeResponse({ status: 404 });
  };

  const uploadApk = async () => {
    uploaded = true;
  };
  const publishSite = async () => {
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
    state: () => ({ uploaded, sitePublished, updateGets, slept, clock }),
  };
}

test('DES-52: missing update.json (404) or missing fields treated as 0', async () => {
  const r404 = await readPublishedUpdate('https://example.test/update.json', async () =>
    makeResponse({ status: 404 }),
  );
  assert.deepEqual(r404, { release: 0, save: 0 });

  const rEmpty = await readPublishedUpdate('https://example.test/update.json', async () =>
    makeResponse({ status: 200, json: {} }),
  );
  assert.deepEqual(rEmpty, { release: 0, save: 0 });
});

test('DES-52: happy path uploads APK, verifies SHA-256, publishes site, and polls until live', async () => {
  const h = makeHarness({
    pollSequence: [
      { status: 200, json: { release: 1005, save: 11 } },
      { status: 200, json: { release: 1006, save: 11 } },
    ],
  });
  const res = await runPublish({
    ...h,
    current: { release: 1006, save: 11, web: 'ccc', native: 'bbb' },
  });
  assert.equal(res.status, 'published');
  assert.equal(res.apkSha256, sha256Hex(h.apkBuffer));
  assert.equal(h.state().uploaded, true);
  assert.equal(h.state().sitePublished, true);
});

test('INV-24: site is NOT published if re-downloaded APK has a different SHA-256', async () => {
  const h = makeHarness({
    apkDownloadBytes: Buffer.from('corrupted-apk-bytes'),
  });
  await assert.rejects(
    () =>
      runPublish({
        ...h,
        current: { release: 1006, save: 11, web: 'ccc', native: 'bbb' },
      }),
    /INV-24|SHA-256 mismatch/i,
  );
  assert.equal(h.state().uploaded, true);
  assert.equal(h.state().sitePublished, false);
});

test('INV-25: smaller release exits without publishing; smaller save fails', async () => {
  const hOlder = makeHarness();
  const resOlder = await runPublish({
    ...hOlder,
    current: { release: 1004, save: 11, web: 'ccc', native: 'bbb' },
  });
  assert.equal(resOlder.status, 'skipped-older');
  assert.equal(hOlder.state().uploaded, false);
  assert.equal(hOlder.state().sitePublished, false);

  const hSave = makeHarness();
  await assert.rejects(
    () =>
      runPublish({
        ...hSave,
        current: { release: 1006, save: 10, web: 'ccc', native: 'bbb' },
      }),
    /INV-25|save/i,
  );
  assert.equal(hSave.state().uploaded, false);
  assert.equal(hSave.state().sitePublished, false);
});

test('DES-52: native "dev" fails before uploading', async () => {
  const h = makeHarness();
  await assert.rejects(
    () =>
      runPublish({
        ...h,
        current: { release: 1006, save: 11, web: 'ccc', native: 'dev' },
      }),
    /dev/i,
  );
  assert.equal(h.state().uploaded, false);
  assert.equal(h.state().sitePublished, false);
});

test('DES-52: polling stops and fails after at most 10 minutes', async () => {
  const h = makeHarness({
    pollSequence: [{ status: 200, json: { release: 1005, save: 11 } }],
  });
  await assert.rejects(
    () =>
      runPublish({
        ...h,
        current: { release: 1006, save: 11, web: 'ccc', native: 'bbb' },
      }),
    /Timed out/i,
  );
  assert.ok(h.state().clock <= 10 * 60 * 1000);
  assert.equal(h.state().clock, 10 * 60 * 1000);
});

test('DES-56: rollback with higher release and same save publishes; rollback with lower save is rejected', async () => {
  const hOk = makeHarness({
    publishedUpdate: { status: 200, json: { release: 1010, save: 12 } },
    pollSequence: [{ status: 200, json: { release: 1011, save: 12 } }],
  });
  const ok = await runPublish({
    ...hOk,
    current: { release: 1011, save: 12, web: 'rollback', native: 'bbb' },
  });
  assert.equal(ok.status, 'published');
  assert.equal(hOk.state().sitePublished, true);

  const hBad = makeHarness({
    publishedUpdate: { status: 200, json: { release: 1010, save: 12 } },
  });
  await assert.rejects(
    () =>
      runPublish({
        ...hBad,
        current: { release: 1011, save: 11, web: 'rollback', native: 'bbb' },
      }),
    /INV-25|save/i,
  );
  assert.equal(hBad.state().sitePublished, false);
});
