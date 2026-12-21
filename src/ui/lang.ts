import { getLang, LANGS, type Lang } from '../i18n';
import { h } from './dom';

/** One button per language; the current one is highlighted. */
export function langRow(onPick: (l: Lang) => void): HTMLElement {
  return h('div', { class: 'btn-row map-styles lang-row no-px' },
    LANGS.map((l) => h('button', {
      class: `btn small${getLang() === l.id ? ' primary' : ''}`,
      onclick: () => { if (getLang() !== l.id) onPick(l.id); },
    }, l.id === 'it' ? '🇮🇹 Italiano' : '🇬🇧 English')),
  );
}
