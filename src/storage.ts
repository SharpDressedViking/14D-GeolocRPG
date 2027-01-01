import { rand } from './util';

/**
 * Single access point to localStorage (DES-1).
 * Only the keys enumerated in DES-1 are accepted.
 */
const EXACT_KEYS = new Set<string>([
  'urbanrpg.save',
  'urbanrpg.save.old',
  'urbanrpg.copy.before.migration',
  'urbanrpg.copy.before.import',
  'urbanrpg.copy.before.newgame',
  'urbanrpg.install',
  'urbanrpg.lang',
  'urbanrpg.update.pending',
  'urbanrpg.update.seen',
  'urbanrpg.update.tried',
  'urbanrpg.backup',
  'urbanrpg.poiCache.v5',
  'urbanrpg.poiStory.v1',
  'urbanrpg.roads.v1',
  'urbanrpg.poiEndpoint',
  'urbanrpg.poiBackoff',
]);

const DAY_COPY_RE = /^urbanrpg\.copy\.day\.\d{4}-\d{2}-\d{2}$/;
const UNREADABLE_COPY_RE = /^urbanrpg\.copy\.unreadable\.\d+$/;
const INSTALL_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

export function isAllowedKey(key: string): boolean {
  return EXACT_KEYS.has(key) || DAY_COPY_RE.test(key) || UNREADABLE_COPY_RE.test(key);
}

function assertAllowed(key: string): void {
  if (!isAllowedKey(key)) throw new Error(`Disallowed storage key: ${key}`);
}

function tryRead(key: string): { ok: true; value: string | null } | { ok: false } {
  try {
    return { ok: true, value: localStorage.getItem(key) };
  } catch {
    return { ok: false };
  }
}

export function get(key: string): string | null {
  assertAllowed(key);
  const res = tryRead(key);
  return res.ok ? res.value : null;
}

export function set(key: string, value: string): boolean {
  assertAllowed(key);
  if (!isReadable()) return false;
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function remove(key: string): void {
  assertAllowed(key);
  if (!isReadable()) return;
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function keys(): string[] {
  try {
    const out: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && isAllowedKey(k)) out.push(k);
    }
    return out;
  } catch {
    return [];
  }
}

export function isReadable(): boolean {
  return tryRead('urbanrpg.install').ok;
}

function makeInstallId(): string {
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += INSTALL_ALPHABET[Math.floor(rand() * INSTALL_ALPHABET.length)];
  }
  return out;
}

/**
 * Returns the 6-character [a-z0-9] installation id, creating and saving it once on first read.
 * If storage is unreadable, returns '' without attempting to write.
 */
export function installId(): string {
  const res = tryRead('urbanrpg.install');
  if (!res.ok) return '';
  if (res.value && /^[a-z0-9]{6}$/.test(res.value)) return res.value;
  const id = makeInstallId();
  return set('urbanrpg.install', id) ? id : '';
}
