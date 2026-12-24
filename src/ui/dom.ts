import { tr } from '../i18n';

type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, any> & { class?: string; style?: string };

/** Tiny hyperscript helper: h('div', {class: 'x', onclick}, 'text', child) */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs | null = null,
  ...children: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k === 'style') el.setAttribute('style', v);
      else if ((k === 'placeholder' || k === 'title' || k === 'aria-label') && typeof v === 'string') el.setAttribute(k, tr(v));
      else if (k in el && typeof v !== 'string') (el as any)[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(typeof c === 'string' ? tr(c) : String(c)));
  }
  return el;
}

export function $(sel: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(sel);
  if (!el) throw new Error(`Missing element ${sel}`);
  return el;
}

export function bar(value: number, max: number, cls: string, label?: string): HTMLElement {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return h(
    'div',
    { class: `bar ${cls}` },
    h('div', { class: 'bar-fill', style: `width:${pct}%` }),
    h('span', { class: 'bar-text' }, label ?? `${Math.floor(value)}/${max}`),
  );
}

let toastTimer: number | undefined;
export function toast(msg: string, ms = 2800): void {
  const el = $('#toast');
  el.textContent = tr(msg);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), ms);
}

let sheetReopen: (() => void) | null = null;

/** The open sheet can be rebuilt (places): a tutorial card may cover it, then bring it back. */
export function setSheetReopen(fn: () => void): void {
  sheetReopen = fn;
}

export function reopenableSheet(): (() => void) | null {
  return sheetOpen() ? sheetReopen : null;
}

/**
 * Show a bottom sheet with the given content. Returns a close function.
 * `modal`: a tap outside doesn't close it (cards that must be read: a stray tap, e.g. on the debug pad
 * under it, used to throw a story card away unseen; user 21/12).
 */
export function openSheet(title: string, content: Node, onClose?: () => void, opts: { modal?: boolean; noClose?: boolean } = {}): () => void {
  const root = $('#sheet');
  sheetReopen = null;
  const close = () => {
    root.classList.remove('open');
    root.replaceChildren();
    onClose?.();
  };
  root.replaceChildren(
    h('div', { class: 'sheet-backdrop', onclick: opts.modal || opts.noClose ? undefined : close }),
    h(
      'div',
      { class: 'sheet-panel' },
      h('div', { class: 'sheet-head' }, h('h2', null, title), opts.noClose ? null : h('button', { class: 'icon-btn', onclick: close, 'aria-label': 'Close' }, '✕')),
      h('div', { class: 'sheet-body' }, content),
    ),
  );
  root.classList.add('open');
  return close;
}

/**
 * Open a sheet on top of the current one (character sheet over the party, gear list over the
 * character). The sheet below stays where it was; closing this one shows it again.
 * With no sheet open it behaves like openSheet.
 */
export function pushSheet(title: string, content: Node, onClose?: () => void): () => void {
  const root = $('#sheet');
  if (!root.classList.contains('open')) {
    root.replaceChildren();
    sheetReopen = null;
  }
  const stacked = root.querySelector('.sheet-panel') !== null;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    backdrop.remove();
    panel.remove();
    if (!root.querySelector('.sheet-panel')) {
      root.classList.remove('open');
      root.replaceChildren();
    }
    onClose?.();
  };
  const backdrop = h('div', { class: 'sheet-backdrop', onclick: close });
  const panel = h(
    'div',
    { class: `sheet-panel${stacked ? ' stacked' : ''}` },
    h('div', { class: 'sheet-head' }, h('h2', null, title), h('button', { class: 'icon-btn', onclick: close, 'aria-label': 'Close' }, '✕')),
    h('div', { class: 'sheet-body' }, content),
  );
  root.append(backdrop, panel);
  root.classList.add('open');
  return close;
}

export function closeSheet(): void {
  const root = $('#sheet');
  root.classList.remove('open');
  root.replaceChildren();
}

export function sheetOpen(): boolean {
  return $('#sheet').classList.contains('open');
}
