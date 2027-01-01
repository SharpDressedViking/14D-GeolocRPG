import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
export const DEFAULT_POLL_INTERVAL_MS = 15_000;
export const DEFAULT_REQUEST_TIMEOUT_MS = 20_000;
export const DEFAULT_RETRY_DELAY_MS = 10_000;
export const DEFAULT_MAX_RETRIES = 2;
export const DEFAULT_APK_URL =
  'https://github.com/SharpDressedViking/14D-GeolocRPG/releases/download/android-latest/urban-quest.apk';
export const DEFAULT_UPDATE_URL =
  'https://sharpdressedviking.github.io/14D-GeolocRPG/update.json';

const SHA256_RE = /^[0-9a-fA-F]{64}$/;
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

/**
 * DES-52 readability check for update.json:
 * JSON object with integer release >= 0, integer save >= 0,
 * non-empty string web, non-empty string native, 64-hex-digit sha256.
 */
export function validateUpdateObject(data) {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return { valid: false, reason: 'update.json must be a JSON object' };
  }
  if (!Number.isInteger(data.release) || data.release < 0) {
    return { valid: false, reason: 'release must be an integer >= 0' };
  }
  if (!Number.isInteger(data.save) || data.save < 0) {
    return { valid: false, reason: 'save must be an integer >= 0' };
  }
  if (typeof data.web !== 'string' || data.web.trim().length === 0) {
    return { valid: false, reason: 'web must be a non-empty string' };
  }
  if (typeof data.native !== 'string' || data.native.trim().length === 0) {
    return { valid: false, reason: 'native must be a non-empty string' };
  }
  if (typeof data.sha256 !== 'string' || !SHA256_RE.test(data.sha256)) {
    return { valid: false, reason: 'sha256 must be 64 hexadecimal characters' };
  }
  return {
    valid: true,
    value: {
      release: data.release,
      save: data.save,
      web: data.web,
      native: data.native,
      sha256: data.sha256,
    },
  };
}

async function fetchWithTimeout(url, fetchFn, requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`Request timed out after ${requestTimeoutMs}ms`));
    }, requestTimeoutMs);
  });
  try {
    return await Promise.race([
      Promise.resolve().then(() => fetchFn(url, { cache: 'no-store', signal: controller.signal })),
      timeoutPromise,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function readResponseJson(res) {
  if (typeof res.text === 'function') {
    const text = await res.text();
    if (!text || !text.trim()) {
      throw new Error('empty response body');
    }
    return JSON.parse(text);
  }
  return res.json();
}

export async function readPublishedUpdateOnce(
  updateUrl,
  fetchFn = fetch,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
) {
  const res = await fetchWithTimeout(updateUrl, fetchFn, requestTimeoutMs);
  if (res.status === 404) {
    return { release: 0, save: 0 };
  }
  if (res.status !== 200) {
    throw new Error(`HTTP ${res.status}`);
  }
  const data = await readResponseJson(res);
  const check = validateUpdateObject(data);
  if (!check.valid) {
    throw new Error(check.reason);
  }
  return {
    release: check.value.release,
    save: check.value.save,
    web: check.value.web,
    native: check.value.native,
    sha256: check.value.sha256,
  };
}

/**
 * Step 1 of DES-52: read published update.json.
 * - HTTP 200 and readable: return its values.
 * - HTTP 404: never published -> { release: 0, save: 0 }.
 * - Anything else (other HTTP status, timeout > 20s, non-JSON, invalid/missing fields):
 *   retry 2 more times spaced 10s apart, then throw.
 */
export async function readPublishedUpdate(updateUrl, fetchFn = fetch, options = {}) {
  const {
    maxRetries = DEFAULT_MAX_RETRIES,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS,
    requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
    sleep = defaultSleep,
    log = () => {},
  } = options;

  let lastErr;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await readPublishedUpdateOnce(updateUrl, fetchFn, requestTimeoutMs);
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        log(
          `Published update.json unreadable (attempt ${attempt + 1}/${maxRetries + 1}): ${err.message}; retrying in ${retryDelayMs}ms`,
        );
        await sleep(retryDelayMs);
      }
    }
  }
  throw new Error(
    `Published update.json unreadable after ${maxRetries + 1} attempts: ${lastErr?.message ?? 'unknown error'}`,
  );
}

/**
 * Steps 1-3 of DES-52 (shared by `pre-site` CLI mode and `runPublish`).
 * Returns `{ status: 'skipped-older' | 'ready', published, current, apkSha256? }`.
 */
export async function runPreSite({
  current,
  apkBuffer,
  updateUrl = DEFAULT_UPDATE_URL,
  apkUrl = DEFAULT_APK_URL,
  fetchFn = fetch,
  uploadApk,
  sleep = defaultSleep,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  maxRetries = DEFAULT_MAX_RETRIES,
  log = () => {},
}) {
  const currentCheck = validateUpdateObject(current);
  if (!currentCheck.valid) {
    throw new Error(`Invalid current update.json: ${currentCheck.reason}`);
  }
  if (!apkBuffer || apkBuffer.length === 0) {
    throw new Error('Missing APK bytes');
  }
  if (typeof uploadApk !== 'function') {
    throw new Error('Missing uploadApk handler');
  }

  // 1. Read published update.json (with DES-52 retry rules)
  const published = await readPublishedUpdate(updateUrl, fetchFn, {
    maxRetries,
    retryDelayMs,
    requestTimeoutMs,
    sleep,
    log,
  });
  log(`Published: release=${published.release}, save=${published.save}`);

  // 2. Monotonicity & native guards (INV-25, DES-52, DES-53)
  if (currentCheck.value.release < published.release) {
    log(
      `Skipping publish: current release ${currentCheck.value.release} < published ${published.release}`,
    );
    return { status: 'skipped-older', published, current: currentCheck.value };
  }
  if (currentCheck.value.save < published.save) {
    throw new Error(
      `INV-25 violation: current save (${currentCheck.value.save}) < published save (${published.save})`,
    );
  }
  if (currentCheck.value.native === 'dev') {
    throw new Error('DES-52 violation: native hash is "dev"');
  }

  // 3. Upload APK to android-latest and re-download to verify SHA-256 (INV-24)
  const expectedSha = sha256Hex(apkBuffer);
  await uploadApk(apkBuffer);

  const apkRes = await fetchWithTimeout(apkUrl, fetchFn, requestTimeoutMs);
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
  return { status: 'ready', published, current: currentCheck.value, apkSha256: expectedSha };
}

/**
 * Step 5 of DES-52 (shared by `verify-site` CLI mode and `runPublish`):
 * poll published update.json until release matches, for at most timeoutMs (max 10 min).
 * Network errors, timeouts, non-200 responses, and unreadable JSON do NOT abort polling.
 */
export async function runVerifySite({
  current,
  updateUrl = DEFAULT_UPDATE_URL,
  fetchFn = fetch,
  sleep = defaultSleep,
  now = () => Date.now(),
  timeoutMs = DEFAULT_TIMEOUT_MS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  log = () => {},
}) {
  const currentCheck = validateUpdateObject(current);
  if (!currentCheck.valid) {
    throw new Error(`Invalid current update.json: ${currentCheck.reason}`);
  }

  const deadline = now() + timeoutMs;
  let lastDetail = 'none';
  while (true) {
    try {
      const check = await readPublishedUpdateOnce(updateUrl, fetchFn, requestTimeoutMs);
      if (check.release === currentCheck.value.release) {
        log(`Site confirmed live at release=${check.release}`);
        return { status: 'live', release: check.release };
      }
      lastDetail = String(check.release);
    } catch (err) {
      lastDetail = `error: ${err.message}`;
      log(`Waiting for site update.json (read error ignored): ${err.message}`);
    }
    if (now() >= deadline) {
      throw new Error(
        `Timed out waiting for published update.json release=${currentCheck.value.release} (last seen ${lastDetail}) after ${timeoutMs}ms`,
      );
    }
    const remaining = deadline - now();
    await sleep(Math.min(pollIntervalMs, Math.max(0, remaining)));
  }
}

/**
 * Executes the 5-step DES-52 publish sequence using the exact same
 * `runPreSite` and `runVerifySite` functions used by `release.yml`.
 */
export async function runPublish({
  current,
  apkBuffer,
  updateUrl = DEFAULT_UPDATE_URL,
  apkUrl = DEFAULT_APK_URL,
  fetchFn = fetch,
  uploadApk,
  publishSite,
  sleep = defaultSleep,
  now = () => Date.now(),
  timeoutMs = DEFAULT_TIMEOUT_MS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  maxRetries = DEFAULT_MAX_RETRIES,
  log = () => {},
}) {
  if (typeof publishSite !== 'function') {
    throw new Error('Missing publishSite handler');
  }

  const pre = await runPreSite({
    current,
    apkBuffer,
    updateUrl,
    apkUrl,
    fetchFn,
    uploadApk,
    sleep,
    retryDelayMs,
    requestTimeoutMs,
    maxRetries,
    log,
  });
  if (pre.status === 'skipped-older') {
    return pre;
  }

  // 4. Publish site (dist + web-bundle.zip + update.json)
  await publishSite(pre.current);

  // 5. Verify published update.json
  await runVerifySite({
    current: pre.current,
    updateUrl,
    fetchFn,
    sleep,
    now,
    timeoutMs,
    pollIntervalMs,
    requestTimeoutMs,
    log,
  });

  return {
    status: 'published',
    published: pre.published,
    current: pre.current,
    apkSha256: pre.apkSha256,
  };
}

function defaultUploadApk(apkPath, tag = 'android-latest') {
  execFileSync('gh', ['release', 'upload', tag, apkPath, '--clobber'], { stdio: 'inherit' });
}

export async function main(argv = process.argv.slice(2), deps = {}) {
  const rootDir = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const updatePath = argv[0] || join(rootDir, 'site', 'update.json');
  const apkPath = argv[1] || join(rootDir, 'urban-quest.apk');
  const mode = argv[2] || 'all'; // 'pre-site' | 'verify-site' | 'all'
  const env = deps.env ?? process.env;
  const fetchFn = deps.fetchFn ?? fetch;
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? (() => Date.now());
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const pollIntervalMs = deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const requestTimeoutMs = deps.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const retryDelayMs = deps.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const maxRetries = deps.maxRetries ?? DEFAULT_MAX_RETRIES;
  const uploadApk = deps.uploadApk ?? (() => defaultUploadApk(apkPath));
  const log = deps.log ?? ((msg) => console.log(`publish: ${msg}`));
  const updateUrl = env.UPDATE_URL || DEFAULT_UPDATE_URL;
  const apkUrl = env.APK_URL || DEFAULT_APK_URL;

  if (!existsSync(updatePath)) {
    throw new Error(`Missing update.json at ${updatePath}`);
  }
  let current;
  try {
    current = JSON.parse(readFileSync(updatePath, 'utf8'));
  } catch (err) {
    throw new Error(`Invalid JSON in current update.json at ${updatePath}: ${err.message}`);
  }

  if (mode === 'verify-site') {
    await runVerifySite({
      current,
      updateUrl,
      fetchFn,
      sleep,
      now,
      timeoutMs,
      pollIntervalMs,
      requestTimeoutMs,
      log,
    });
    return;
  }

  if (mode !== 'pre-site' && mode !== 'all') {
    throw new Error(`Unknown publish mode: ${mode}`);
  }

  if (!existsSync(apkPath)) {
    throw new Error(`Missing APK at ${apkPath}`);
  }
  const apkBuffer = readFileSync(apkPath);

  if (mode === 'pre-site') {
    const result = await runPreSite({
      current,
      apkBuffer,
      updateUrl,
      apkUrl,
      fetchFn,
      uploadApk,
      sleep,
      retryDelayMs,
      requestTimeoutMs,
      maxRetries,
      log,
    });
    if (env.GITHUB_OUTPUT) {
      appendFileSync(env.GITHUB_OUTPUT, `skip=${result.status === 'skipped-older'}\n`);
    }
    return;
  }

  await runPublish({
    current,
    apkBuffer,
    updateUrl,
    apkUrl,
    fetchFn,
    uploadApk,
    publishSite: async () => {
      throw new Error(
        'Site publish must be run by the GitHub Pages workflow step (use pre-site / verify-site)',
      );
    },
    sleep,
    now,
    timeoutMs,
    pollIntervalMs,
    requestTimeoutMs,
    retryDelayMs,
    maxRetries,
    log,
  });
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error(`publish: FAILED — ${err.message}`);
    process.exit(1);
  });
}
