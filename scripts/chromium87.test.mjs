import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CHROMIUM87_BUILDS, ensureChromium87, resolvePlatformSpec } from './chromium87.mjs';

test('DES-86 pins expected Linux and Windows builds and SHA-256 digests', () => {
  assert.equal(CHROMIUM87_BUILDS.linux.archive, 'Linux_x64/812847/chrome-linux.zip');
  assert.equal(CHROMIUM87_BUILDS.linux.sha256, '36759ed6d151645d00a3a015200334edc70188b422eec51bcaa5790c8e906e27');
  assert.equal(CHROMIUM87_BUILDS.win32.archive, 'Win_x64/812845/chrome-win.zip');
  assert.equal(CHROMIUM87_BUILDS.win32.sha256, '09e9703434b5a11bf5295272cd9fad9f469073ff878339102c4fdcb919b36283');
});

test('rejects unsupported operating system with clear reason', () => {
  assert.throws(
    () => resolvePlatformSpec('darwin'),
    /only supported on Linux and Windows/i,
  );
});

test('fails when download returns HTTP error', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uq-c87-http-'));
  try {
    await assert.rejects(
      () =>
        ensureChromium87({
          platform: 'linux',
          cacheDir: dir,
          fetchFn: async () => ({ ok: false, status: 503 }),
        }),
      /Failed to download Chromium 87.*HTTP 503/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fails when download throws network error', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uq-c87-net-'));
  try {
    await assert.rejects(
      () =>
        ensureChromium87({
          platform: 'linux',
          cacheDir: dir,
          fetchFn: async () => {
            throw new Error('ECONNRESET');
          },
        }),
      /Failed to download Chromium 87.*ECONNRESET/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fails when SHA-256 differs by one hex digit', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uq-c87-sha-'));
  const payload = Buffer.from('fake-zip-payload');
  const realSha = createHash('sha256').update(payload).digest('hex');
  const badSha = (realSha[0] === '0' ? '1' : '0') + realSha.slice(1);
  try {
    await assert.rejects(
      () =>
        ensureChromium87({
          platform: 'linux',
          cacheDir: dir,
          builds: {
            linux: { archive: 'test.zip', sha256: badSha, executable: join('chrome-linux', 'chrome') },
          },
          fetchFn: async () => ({
            ok: true,
            arrayBuffer: async () => payload,
          }),
          extractFn: () => {
            throw new Error('should never extract on bad sha256');
          },
        }),
      /SHA-256 mismatch/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('extracts and caches when SHA-256 matches', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'uq-c87-ok-'));
  const payload = Buffer.from('valid-zip-payload');
  const realSha = createHash('sha256').update(payload).digest('hex');
  let fetchCount = 0;
  try {
    const exe1 = await ensureChromium87({
      platform: 'linux',
      cacheDir: dir,
      builds: {
        linux: { archive: 'test.zip', sha256: realSha, executable: join('chrome-linux', 'chrome') },
      },
      fetchFn: async () => {
        fetchCount++;
        return { ok: true, arrayBuffer: async () => payload };
      },
      extractFn: (_zip, dest) => {
        mkdirSync(join(dest, 'chrome-linux'), { recursive: true });
        writeFileSync(join(dest, 'chrome-linux', 'chrome'), 'bin');
      },
    });
    assert.equal(fetchCount, 1);
    assert.equal(readFileSync(join(dir, 'chromium87.sha256'), 'utf8').trim(), realSha);

    const exe2 = await ensureChromium87({
      platform: 'linux',
      cacheDir: dir,
      builds: {
        linux: { archive: 'test.zip', sha256: realSha, executable: join('chrome-linux', 'chrome') },
      },
      fetchFn: async () => {
        fetchCount++;
        throw new Error('should reuse cache');
      },
      extractFn: () => {
        throw new Error('should reuse cache');
      },
    });
    assert.equal(exe1, exe2);
    assert.equal(fetchCount, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
