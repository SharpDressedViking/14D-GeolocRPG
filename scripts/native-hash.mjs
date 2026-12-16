// Fingerprint of everything that ends up in the native Android shell:
// tracked files under android/, capacitor.config.json and the versions of the
// native plugins. The Android app only installs a web update when the update
// was built for the same fingerprint; otherwise a new APK is needed.
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export function nativeHash(root = process.cwd()) {
  const h = createHash('sha256');
  try {
    h.update(execSync('git ls-files -s android capacitor.config.json', { cwd: root, encoding: 'utf8' }));
  } catch {
    return 'dev';
  }
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
  for (const [path, info] of Object.entries(lock.packages ?? {}).sort()) {
    if (/^node_modules\/@(capacitor|capgo)\/[^/]+$/.test(path)) h.update(`${path}@${info.version}\n`);
  }
  return h.digest('hex').slice(0, 12);
}

if (import.meta.url === `file://${process.argv[1]}`) console.log(nativeHash());
