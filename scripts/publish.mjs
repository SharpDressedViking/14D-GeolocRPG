import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
export const DEFAULT_POLL_INTERVAL_MS = 15_000;
export const DEFAULT_APK_URL =
  'https://github.com/SharpDressedViking/14D-GeolocRPG/releases/download/android-latest/urban-quest.apk';
export const DEFAULT_UPDATE_URL =
  'https://sharpdressedviking.github.io/14D-GeolocRPG/update.json';

export function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

/**
 * Step 1 of DES-52: read published update.json.
 * 404 or missing release/save are treated as 0.
 */
export async function readPublishedUpdate(updateUrl, fetchFn = fetch) {
  const res = await fetchFn(updateUrl, { cache: 'no-store' });
  if (res.status === 404) {
    return { release: 0, save: 0 };
  }
  if (!res.ok) {
    throw new Error(`Failed to fetch published update.json (${res.status})`);
  }
  let data;
  try {
    data = await res.json();
  } catch {
    return { release: 0, save: 0 };
  }
  const release = Number.isInteger(data?.release) ? data.release : 0;
  const save = Number.isInteger(data?.save) ? data.save : 0;
  return { release, save };
}

/**
 * Executes the 5-step DES-52 publish sequence.
 * Stops at the first failure.
 *
 * Returns `{ status: 'published' | 'skipped-older', published, current, apkSha256 }`.
 */
export async function runPublish({
  current,
  apkBuffer,
  updateUrl = DEFAULT_UPDATE_URL,
  apkUrl = DEFAULT_APK_URL,
  fetchFn = fetch,
  uploadApk,
  publishSite,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  now = () => Date.now(),
  timeoutMs = DEFAULT_TIMEOUT_MS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  log = () => {},
}) {
  if (!current || typeof current !== 'object') {
    throw new Error('Missing current update.json payload');
  }
  if (!apkBuffer || apkBuffer.length === 0) {
    throw new Error('Missing APK bytes');
  }
  if (typeof uploadApk !== 'function') {
    throw new Error('Missing uploadApk handler');
  }
  if (typeof publishSite !== 'function') {
    throw new Error('Missing publishSite handler');
  }

  // 1. Read published update.json
  const published = await readPublishedUpdate(updateUrl, fetchFn);
  log(`Published: release=${published.release}, save=${published.save}`);

  // 2. Monotonicity & native guards (INV-25, DES-52, DES-53)
  if (current.release < published.release) {
    log(`Skipping publish: current release ${current.release} < published ${published.release}`);
    return { status: 'skipped-older', published, current };
  }
  if (current.save < published.save) {
    throw new Error(
      `INV-25 violation: current save (${current.save}) < published save (${published.save})`,
    );
  }
  if (current.native === 'dev') {
    throw new Error('DES-52 violation: native hash is "dev"');
  }

  // 3. Upload APK to android-latest and re-download to verify SHA-256 (INV-24)
  const expectedSha = sha256Hex(apkBuffer);
  await uploadApk(apkBuffer);

  const apkRes = await fetchFn(apkUrl, { cache: 'no-store' });
  if (!apkRes.ok) {
    throw new Error(`Failed to re-download APK from ${apkUrl} (${apkRes.status})`);
  }
  const downloadedBuf = Buffer.from(await apkRes.arrayBuffer());
  const downloadedSha = sha256Hex(downloadedBuf);
  if (downloadedSha !== expectedSha) {
    throw new Error(
      `INV-24 violation: re-downloaded APK SHA-256 mismatch (expected ${expectedSha}, got ${downloadedSha})`,
    );
  }
  log(`APK verified at ${apkUrl}: sha256=${expectedSha}`);

  // 4. Publish site (dist + web-bundle.zip + update.json)
  await publishSite(current);

  // 5. Poll published update.json until release matches, up to timeoutMs (max 10 min)
  const deadline = now() + timeoutMs;
  while (true) {
    const check = await readPublishedUpdate(updateUrl, fetchFn);
    if (check.release === current.release) {
      log(`Site confirmed live at release=${check.release}`);
      return { status: 'published', published, current, apkSha256: expectedSha };
    }
    if (now() >= deadline) {
      throw new Error(
        `Timed out waiting for published update.json release=${current.release} (last seen ${check.release}) after ${timeoutMs}ms`,
      );
    }
    const remaining = deadline - now();
    await sleep(Math.min(pollIntervalMs, Math.max(0, remaining)));
  }
}

function defaultUploadApk(apkPath, tag = 'android-latest') {
  execFileSync('gh', ['release', 'upload', tag, apkPath, '--clobber'], { stdio: 'inherit' });
}

async function main() {
  const args = process.argv.slice(2);
  const rootDir = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const updatePath = args[0] || join(rootDir, 'site', 'update.json');
  const apkPath = args[1] || join(rootDir, 'urban-quest.apk');
  const mode = args[2] || 'all'; // 'pre-site' | 'verify-site' | 'all'

  if (!existsSync(updatePath)) {
    throw new Error(`Missing update.json at ${updatePath}`);
  }
  const current = JSON.parse(readFileSync(updatePath, 'utf8'));

  if (mode === 'verify-site') {
    const updateUrl = process.env.UPDATE_URL || DEFAULT_UPDATE_URL;
    const deadline = Date.now() + DEFAULT_TIMEOUT_MS;
    while (true) {
      const check = await readPublishedUpdate(updateUrl, fetch);
      if (check.release === current.release) {
        console.log(`publish: site live at release=${check.release}`);
        return;
      }
      if (Date.now() >= deadline) {
        throw new Error(
          `Timed out waiting for published update.json release=${current.release} (last seen ${check.release})`,
        );
      }
      await new Promise((r) => setTimeout(r, DEFAULT_POLL_INTERVAL_MS));
    }
  }

  if (!existsSync(apkPath)) {
    throw new Error(`Missing APK at ${apkPath}`);
  }
  const apkBuffer = readFileSync(apkPath);

  if (mode === 'pre-site') {
    const published = await readPublishedUpdate(process.env.UPDATE_URL || DEFAULT_UPDATE_URL);
    if (current.release < published.release) {
      console.log(`SKIP_PUBLISH=true (current ${current.release} < published ${published.release})`);
      if (process.env.GITHUB_OUTPUT) {
        const fs = await import('node:fs');
        fs.appendFileSync(process.env.GITHUB_OUTPUT, 'skip=true\n');
      }
      return;
    }
    if (current.save < published.save) {
      throw new Error(`INV-25 violation: current save (${current.save}) < published save (${published.save})`);
    }
    if (current.native === 'dev') {
      throw new Error('DES-52 violation: native hash is "dev"');
    }
    const expectedSha = sha256Hex(apkBuffer);
    defaultUploadApk(apkPath);
    const apkUrl = process.env.APK_URL || DEFAULT_APK_URL;
    const apkRes = await fetch(apkUrl, { cache: 'no-store' });
    if (!apkRes.ok) {
      throw new Error(`Failed to re-download APK from ${apkUrl} (${apkRes.status})`);
    }
    const downloadedSha = sha256Hex(Buffer.from(await apkRes.arrayBuffer()));
    if (downloadedSha !== expectedSha) {
      throw new Error(`INV-24 violation: APK SHA-256 mismatch (expected ${expectedSha}, got ${downloadedSha})`);
    }
    if (process.env.GITHUB_OUTPUT) {
      const fs = await import('node:fs');
      fs.appendFileSync(process.env.GITHUB_OUTPUT, 'skip=false\n');
    }
    console.log(`publish: APK verified at ${apkUrl} (${expectedSha})`);
    return;
  }

  await runPublish({
    current,
    apkBuffer,
    updateUrl: process.env.UPDATE_URL || DEFAULT_UPDATE_URL,
    apkUrl: process.env.APK_URL || DEFAULT_APK_URL,
    uploadApk: () => defaultUploadApk(apkPath),
    publishSite: async () => {
      throw new Error('Site publish must be run by the GitHub Pages workflow step (use pre-site / verify-site)');
    },
  });
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error(`publish: FAILED — ${err.message}`);
    process.exit(1);
  });
}
