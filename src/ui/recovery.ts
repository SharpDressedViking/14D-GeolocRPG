import { CLASSES } from '../data/classes';
import { tr } from '../i18n';
import { exportText, listCopies, readCopy, readSave, replaceCurrent, writeCurrent, type CopyInfo, type CopyReason } from '../saves';
import { MIN_SAVE_VERSION, SAVE_VERSION } from '../state';
import * as storage from '../storage';
import type { GameState } from '../types';
import { APK_URL, applyUpdateNow, checkForUpdate, update, updateLabel } from '../update';
import { h, toast } from './dom';

export const MAX_SAVE_BYTES = 5 * 1024 * 1024;

export type RecoveryMode = 'unreadable' | 'newer' | 'create' | 'menu';

export interface RecoveryOptions {
  mode: RecoveryMode;
  currentState?: GameState | null;
  onCreateNew?: () => void;
  onBeforeExport?: () => void;
}

const REASON_LABELS: Record<CopyReason, string> = {
  day: 'Daily copy',
  migration: 'Before update',
  import: 'Before import',
  newgame: 'Before new game',
  unreadable: 'Unreadable save',
  external: 'External backup',
};

const encoder = new TextEncoder();

function localDay(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function className(classId: string): string {
  const def = CLASSES[classId as keyof typeof CLASSES];
  return def ? tr(def.name) : classId;
}

function copySummary(c: CopyInfo): string {
  const hero = c.hero
    ? `${c.hero.name} · ${className(c.hero.classId)} ${tr('Lv')} ${c.hero.level}`
    : tr('Unreadable save');
  return `${hero} · ${c.day} · ${tr(REASON_LABELS[c.reason] ?? c.reason)}`;
}

function stateSummary(s: GameState): string {
  const day = typeof s.savedAt === 'number' && Number.isFinite(s.savedAt) ? localDay(s.savedAt) : '—';
  return `${s.player.name} · ${className(s.player.classId)} ${tr('Lv')} ${s.player.level} · ${day}`;
}

function lastExternalBackupText(): string {
  const raw = storage.get('urbanrpg.backup');
  if (!raw) return tr('Last external backup: none yet.');
  try {
    const obj = JSON.parse(raw) as { day?: unknown; at?: unknown; savedAt?: unknown; error?: unknown };
    const date = typeof obj?.day === 'string' && obj.day
      ? obj.day
      : typeof obj?.at === 'number' && Number.isFinite(obj.at)
        ? localDay(obj.at)
        : typeof obj?.savedAt === 'number' && Number.isFinite(obj.savedAt)
          ? localDay(obj.savedAt)
          : '';
    const err = typeof obj?.error === 'string' && obj.error ? obj.error : '';
    const base = date ? tr(`Last external backup: ${date}.`) : tr('Last external backup: none yet.');
    if (!err) return base;
    const reason = err === 'space'
      ? tr('Last backup failed: not enough space. Free some space and try again.')
      : err === 'permission'
        ? tr('Last backup failed: storage permission needed. Allow it in Android settings.')
        : tr('Last backup failed. It will try again when you leave the game.');
    return `${base} ${reason}`;
  } catch {
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return tr(`Last external backup: ${raw}.`);
  }
  return tr('Last external backup: none yet.');
}

function classifyInvalidText(raw: string): string {
  if (encoder.encode(raw).length > MAX_SAVE_BYTES) {
    return 'File is too large (max 5 MB).';
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return 'File is corrupted and could not be read.';
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return 'This file is not a valid Urban Quest save.';
  }
  let doc = parsed as Record<string, unknown>;
  // Unwrap DES-6 copy/external envelope so a truncated inner save is reported as corrupted (R4/R-6).
  if (doc.format === 1 && 'reason' in doc && typeof doc.text === 'string') {
    try {
      const inner = JSON.parse(doc.text);
      if (!inner || typeof inner !== 'object' || Array.isArray(inner)) {
        return 'File is corrupted and could not be read.';
      }
      doc = inner as Record<string, unknown>;
    } catch {
      return 'File is corrupted and could not be read.';
    }
  }
  const v = doc.version;
  if (v !== undefined && v !== null) {
    if (typeof v !== 'number' || !Number.isInteger(v)) {
      return 'File is corrupted and could not be read.';
    }
    if (v > SAVE_VERSION) return 'Save is from a newer version. Update the app to load it.';
    if (v < MIN_SAVE_VERSION) return 'This save is from before the progress reset. Start a new character.';
    // Version is within supported range, yet readSave rejected it -> corrupted / missing required field.
    return 'File is corrupted and could not be read.';
  }
  // No version field: only treat as pre-reset save if it resembles Urban Quest data; otherwise foreign JSON.
  if ('player' in doc || 'coins' in doc || 'companions' in doc || 'quests' in doc) {
    return 'This save is from before the progress reset. Start a new character.';
  }
  return 'This file is not a valid Urban Quest save.';
}

/**
 * Shared save-recovery block used in three places (DES-32):
 * boot failure (unreadable / newer), character creation, and Menu -> Save.
 */
export function renderRecoveryBlock(opts: RecoveryOptions): HTMLElement {
  const { mode, currentState = null, onCreateNew } = opts;
  const msgEl = h('div', { class: 'recovery-msg muted small hidden' });
  const confirmEl = h('div', { class: 'recovery-confirm hidden' });

  const showMsg = (text: string, isError = true) => {
    msgEl.textContent = tr(text);
    msgEl.classList.remove('hidden');
    msgEl.classList.toggle('bad', isError);
  };

  const clearConfirm = () => {
    confirmEl.replaceChildren();
    confirmEl.classList.add('hidden');
  };

  const performReplace = (raw: string) => {
    clearConfirm();
    if (!replaceCurrent(raw, 'import')) {
      showMsg('Not enough space to save the restored game. Free some space and try again.', true);
      return;
    }
    location.reload();
  };

  const attemptRestore = (raw: string) => {
    clearConfirm();
    const trimmed = raw.trim();
    if (!trimmed) {
      showMsg('This file is not a valid Urban Quest save.', true);
      return;
    }
    if (encoder.encode(trimmed).length > MAX_SAVE_BYTES) {
      showMsg('File is too large (max 5 MB).', true);
      return;
    }
    const parsed = readSave(trimmed);
    if (parsed.outcome !== 'ok') {
      showMsg(classifyInvalidText(trimmed), true);
      return;
    }
    if (currentState || parsed.battleDropped) {
      const parts: Node[] = [];
      if (currentState) {
        parts.push(
          h('p', { class: 'small' }, 'Replace your current game with this save?'),
          h('div', { class: 'recovery-compare small' },
            h('div', null, h('strong', null, 'Current: '), stateSummary(currentState)),
            h('div', null, h('strong', null, 'Restore: '), stateSummary(parsed.state)),
          ),
        );
      }
      if (parsed.battleDropped) {
        parts.push(h('p', { class: 'small recovery-battle-dropped' }, 'The saved battle could not be restored and will be cancelled.'));
      }
      parts.push(
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn primary small', onclick: () => performReplace(trimmed) }, currentState ? 'Confirm replace' : 'Continue'),
          h('button', { class: 'btn ghost small', onclick: clearConfirm }, 'Cancel'),
        ),
      );
      confirmEl.replaceChildren(...parts);
      confirmEl.classList.remove('hidden');
      return;
    }
    performReplace(trimmed);
  };

  const children: (HTMLElement | null)[] = [];

  let restoreNotify: (() => void) | null = null;
  if (mode === 'unreadable') {
    children.push(
      h('p', { class: 'muted' }, 'Your saved game could not be read. The original text has been kept in an internal copy. Restore a copy, a backup file, or pasted text below.'),
    );
  } else if (mode === 'newer') {
    // Outside game mode there is no Menu: never let update.notify toast point to Menu (DES-32).
    const prevNotify = update.notify;
    update.notify = () => {};
    restoreNotify = () => { update.notify = prevNotify; };

    const updateBox = h('div', { class: 'recovery-update' });
    const renderUpdateBox = () => {
      const action: HTMLElement | null =
        update.status === 'checking' || update.status === 'downloading'
          ? null
          : update.status === 'ready'
            ? h('button', { class: 'btn primary small', onclick: () => void applyUpdateNow() }, 'Restart now')
            : update.status === 'apk'
              ? h('a', { class: 'btn primary small', href: APK_URL }, 'Download new app')
              : h('button', { class: 'btn primary small', onclick: () => void checkForUpdate(true) }, 'Check for updates');
      updateBox.replaceChildren(
        h('p', { class: 'muted small recovery-update-status' }, updateLabel()),
        ...(action ? [action] : []),
      );
    };
    update.onChange = renderUpdateBox;
    renderUpdateBox();

    children.push(
      h('p', { class: 'muted' }, 'Your saved game comes from a newer version of Urban Quest. Update the app to continue playing it, or restore an older copy below.'),
      updateBox,
    );
  }

  if (mode === 'menu' && currentState) {
    const exportArea = h('textarea', { class: 'save-text', readonly: true, rows: 3 });
    children.push(
      h('p', { class: 'muted small' }, lastExternalBackupText()),
      h('p', { class: 'muted small' }, 'The game saves automatically on this device. Export a copy before uninstalling or clearing browser data.'),
      h('p', { class: 'muted small recovery-privacy' }, 'Note: exported saves and external backups contain your Base location.'),
      h('button', {
        class: 'btn small',
        onclick: async () => {
          opts.onBeforeExport?.();
          writeCurrent(currentState, null);
          exportArea.value = exportText(currentState, null);
          exportArea.select();
          try {
            await navigator.clipboard.writeText(exportArea.value);
            toast('Save copied to clipboard.');
          } catch {
            toast('Select the text and copy it.');
          }
        },
      }, '📤 Export'),
      exportArea,
    );
  }

  // Internal copies
  const copies = listCopies();
  if (copies.length > 0 || mode === 'unreadable' || mode === 'newer') {
    const list = copies.length
      ? copies.map((c) => h('div', { class: 'recovery-copy' },
          h('span', { class: 'small' }, copySummary(c)),
          h('button', {
            class: 'btn small',
            onclick: () => {
              const raw = readCopy(c.key);
              if (raw === null) {
                showMsg('File is corrupted and could not be read.', true);
                return;
              }
              attemptRestore(raw);
            },
          }, 'Restore'),
        ))
      : [h('p', { class: 'muted small' }, 'No internal copies found.')];
    children.push(
      h('div', { class: 'recovery-section' },
        h('h4', { class: 'small' }, 'Internal copies'),
        ...list,
      ),
    );
  }

  // External file picker (no accept filter per DES-32; 5 MB limit)
  const fileInput = h('input', { type: 'file', class: 'recovery-file' }) as HTMLInputElement;
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    if (file.size > MAX_SAVE_BYTES) {
      showMsg('File is too large (max 5 MB).', true);
      fileInput.value = '';
      return;
    }
    file.text().then(
      (text) => {
        attemptRestore(text);
        fileInput.value = '';
      },
      () => {
        showMsg('File is corrupted and could not be read.', true);
        fileInput.value = '';
      },
    );
  });
  children.push(
    h('div', { class: 'recovery-section' },
      h('h4', { class: 'small' }, 'Backup file'),
      fileInput,
      mode !== 'menu' ? h('p', { class: 'muted small recovery-privacy' }, 'Note: exported saves and external backups contain your Base location.') : null,
    ),
  );

  // Paste text
  const importArea = h('textarea', { class: 'save-text', rows: 3, placeholder: 'Paste an exported save…' }) as HTMLTextAreaElement;
  children.push(
    h('div', { class: 'recovery-section' },
      h('h4', { class: 'small' }, 'Paste save text'),
      importArea,
      h('button', {
        class: 'btn small',
        onclick: () => attemptRestore(importArea.value),
      }, mode === 'menu' ? '📥 Import (replaces current game)' : 'Load'),
    ),
  );

  children.push(msgEl, confirmEl);

  // Separated "Create a character" action on boot failure screens
  if ((mode === 'unreadable' || mode === 'newer') && onCreateNew) {
    children.push(
      h('div', { class: 'recovery-sep' },
        h('button', { class: 'btn ghost big', onclick: () => { restoreNotify?.(); onCreateNew(); } }, 'Create a character'),
      ),
    );
  }

  return h('div', { class: 'recovery-block' }, ...children);
}
