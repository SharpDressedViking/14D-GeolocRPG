import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_BASE_URL = 'https://commondatastorage.googleapis.com/chromium-browser-snapshots';
export const DEFAULT_CACHE_DIR = join(ROOT_DIR, 'node_modules', '.cache', 'chromium87');

export const CHROMIUM87_BUILDS = {
  linux: {
    archive: 'Linux_x64/812847/chrome-linux.zip',
    sha256: '36759ed6d151645d00a3a015200334edc70188b422eec51bcaa5790c8e906e27',
    executable: join('chrome-linux', 'chrome'),
  },
  win32: {
    archive: 'Win_x64/812845/chrome-win.zip',
    sha256: '09e9703434b5a11bf5295272cd9fad9f469073ff878339102c4fdcb919b36283',
    executable: join('chrome-win', 'chrome.exe'),
  },
};

export function resolvePlatformSpec(platform = process.platform, builds = CHROMIUM87_BUILDS) {
  const spec = builds[platform];
  if (!spec) {
    throw new Error(`Chromium 87 tests are only supported on Linux and Windows (current platform: ${platform})`);
  }
  return spec;
}

export function sha256OfBuffer(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

export function verifySha256(filePath, expectedSha256) {
  const buf = readFileSync(filePath);
  const actual = sha256OfBuffer(buf);
  if (actual !== expectedSha256) {
    throw new Error(`SHA-256 mismatch for Chromium 87 archive: expected ${expectedSha256}, got ${actual}`);
  }
  return actual;
}

function defaultExtractZip(zipPath, destDir, platform = process.platform) {
  if (platform === 'win32') {
    execFileSync(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${zipPath.replaceAll("'", "''")}' -DestinationPath '${destDir.replaceAll("'", "''")}' -Force`],
      { stdio: 'pipe' },
    );
  } else {
    execFileSync('unzip', ['-q', '-o', zipPath, '-d', destDir], { stdio: 'pipe' });
  }
}

export async function ensureChromium87(opts = {}) {
  const platform = opts.platform ?? process.platform;
  const spec = resolvePlatformSpec(platform, opts.builds ?? CHROMIUM87_BUILDS);
  const cacheDir = opts.cacheDir ?? DEFAULT_CACHE_DIR;
  const baseUrl = opts.baseUrl ?? DEFAULT_BASE_URL;
  const fetchFn = opts.fetchFn ?? globalThis.fetch;
  const extractFn = opts.extractFn ?? ((zip, dest) => defaultExtractZip(zip, dest, platform));

  const exePath = join(cacheDir, spec.executable);
  const zipPath = join(cacheDir, 'chromium87.zip');
  const stampPath = join(cacheDir, 'chromium87.sha256');

  if (existsSync(exePath) && existsSync(stampPath)) {
    const stamped = readFileSync(stampPath, 'utf8').trim();
    if (stamped === spec.sha256) {
      return exePath;
    }
  }

  mkdirSync(cacheDir, { recursive: true });
  const url = `${baseUrl}/${spec.archive}`;
  let res;
  try {
    res = await fetchFn(url);
  } catch (err) {
    throw new Error(`Failed to download Chromium 87 from ${url}: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!res || !res.ok) {
    throw new Error(`Failed to download Chromium 87 from ${url}: HTTP ${res?.status ?? 'unknown'}`);
  }

  const data = Buffer.from(await res.arrayBuffer());
  writeFileSync(zipPath, data);

  try {
    verifySha256(zipPath, spec.sha256);
  } catch (err) {
    rmSync(zipPath, { force: true });
    throw err;
  }

  try {
    extractFn(zipPath, cacheDir);
  } finally {
    rmSync(zipPath, { force: true });
  }

  if (!existsSync(exePath)) {
    throw new Error(`Chromium 87 executable not found after extraction: ${exePath}`);
  }

  writeFileSync(stampPath, `${spec.sha256}\n`, 'utf8');
  return exePath;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ensureChromium87()
    .then((exe) => {
      console.log(exe);
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
