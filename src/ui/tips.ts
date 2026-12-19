import type { App } from '../app';
import { markTip, nextTip, skipAllTips } from '../tutorial';
import { $, h, sheetOpen } from './dom';
import { openParty } from './panels';

let shownId: string | null = null;

/** Shows the next first-play tip when nothing else is on screen. Cheap: safe to call every second. */
export function renderTip(app: App): void {
  const el = $('#tip');
  if (app.battle || sheetOpen()) {
    if (shownId) hide(el);
    return;
  }
  const kinds = app.allPois().filter((p) => app.inRange.has(p.id)).map((p) => p.type);
  const tip = nextTip(app.s, { inRange: kinds });
  if (!tip) {
    if (shownId) hide(el);
    return;
  }
  if (tip.id === shownId) return;
  shownId = tip.id;
  const done = () => {
    markTip(app.s, tip.id);
    hide(el);
    app.changed();
  };
  el.replaceChildren(
    h(
      'div',
      { class: 'tip-card' },
      h('div', { class: 'tip-head' }, h('span', { class: 'tip-icon' }, tip.icon), h('b', null, tip.title)),
      h('p', null, tip.text),
      h(
        'div',
        { class: 'btn-row' },
        h('button', { class: 'btn primary small', onclick: done }, 'Got it'),
        tip.action
          ? h('button', { class: 'btn small', onclick: () => { done(); openParty(app); } }, tip.action.label)
          : null,
      ),
      h('button', {
        class: 'tip-skip',
        onclick: () => {
          skipAllTips(app.s);
          hide(el);
          app.changed();
        },
      }, 'Skip all tips'),
    ),
  );
  el.classList.remove('hidden');
}

function hide(el: HTMLElement): void {
  shownId = null;
  el.classList.add('hidden');
  el.replaceChildren();
}
