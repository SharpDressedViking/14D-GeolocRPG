// Fingerprint of everything that ends up in the native Android shell:
// tracked files under android/, capacitor.config.json and the versions of the
// native plugins. Excludes android/app/src/test/ and android/app/src/androidTest/ (DES-53).
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const EXCLUDED_RE = /^android\/app\/src\/(test|androidTest)\//;

export function filterNativeLines(lsFilesOutput) {
  return lsFilesOutput
    .split(/\r?\n/)
    .filter((line) => {
      if (!line.trim()) return false;
      const tab = line.indexOf('\t');
      const path = tab >= 0 ? line.slice(tab + 1) : line.trim();
      return !EXCLUDED_RE.test(path.replaceAll('\\', '/'));
    })
    .join('\n');
}

export function nativeHash(root = process.cwd()) {
  const h = createHash('sha256');
  try {
    const raw = execSync('git ls-files -s android capacitor.config.json', { cwd: root, encoding: 'utf8' });
    h.update(filterNativeLines(raw));
  } catch {
    return 'dev';
  }
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  for (const [path, info] of Object.entries(lock.packages ?? {}).sort()) {
    if (/^node_modules\/@(capacitor|capgo)\/[^/]+$/.test(path)) h.update(`${path}@${info.version}\n`);
  }
  return h.digest('hex').slice(0, 12);
}

if (import.meta.url === `file:///${process.argv[1]?.replaceAll('\\', '/')}`) console.log(nativeHash());
