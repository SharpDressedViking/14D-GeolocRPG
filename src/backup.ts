import { Capacitor, registerPlugin } from '@capacitor/core';
import type { CopyEnvelope } from './saves';
import * as storage from './storage';

export type BackupPermission = 'granted' | 'prompt' | 'denied' | 'unavailable';
export type BackupErrorCode = 'permission' | 'space' | 'io';

export type BackupWriteResult =
  | { ok: true; name: string }
  | { ok: false; error: BackupErrorCode };

interface BackupFilePlugin {
  status(): Promise<{ permission: 'granted' | 'prompt' | 'denied' }>;
  requestPermission(): Promise<{ permission: 'granted' | 'prompt' | 'denied' }>;
  write(options: { name: string; text: string; install: string; keep: number }): Promise<{ name: string }>;
}

const BackupFile = registerPlugin<BackupFilePlugin>('BackupFile');

const KEEP_COUNT = 3;

function mapErrorCode(err: unknown): BackupErrorCode {
  const raw = typeof (err as { code?: unknown })?.code === 'string'
    ? (err as { code: string }).code.toLowerCase()
    : '';
  if (raw === 'permission' || raw === 'space' || raw === 'io') return raw;
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  if (msg.includes('permission')) return 'permission';
  if (msg.includes('space')) return 'space';
  return 'io';
}

/** Returns current backup folder permission status; 'unavailable' in the browser (DES-30). */
export async function backupStatus(): Promise<BackupPermission> {
  if (!Capacitor.isNativePlatform()) return 'unavailable';
  try {
    const res = await BackupFile.status();
    return res.permission;
  } catch {
    return 'unavailable';
  }
}

/** Requests backup storage permission (Android 8/9); 'unavailable' in the browser (DES-30). */
export async function askBackupPermission(): Promise<BackupPermission> {
  if (!Capacitor.isNativePlatform()) return 'unavailable';
  try {
    const res = await BackupFile.requestPermission();
    return res.permission;
  } catch {
    return 'denied';
  }
}

/**
 * Writes a daily external backup envelope to Download/Urban Quest (DES-10, DES-30).
 * Keeps the 3 most recent files for this installation; never touches other installations.
 */
export async function writeBackup(envelope: CopyEnvelope): Promise<BackupWriteResult> {
  if (!Capacitor.isNativePlatform()) return { ok: false, error: 'io' };
  const install = storage.installId();
  if (!install) return { ok: false, error: 'io' };
  const name = `urban-quest-${envelope.day}-${install}.json`;
  const externalEnvelope: CopyEnvelope = { ...envelope, reason: 'external' };
  try {
    const res = await BackupFile.write({
      name,
      text: JSON.stringify(externalEnvelope),
      install,
      keep: KEEP_COUNT,
    });
    return { ok: true, name: res.name };
  } catch (err) {
    return { ok: false, error: mapErrorCode(err) };
  }
}
