import type { App } from '../app';
import { GUIDE_STEPS, guideCardRead, guideObjective, skipGuide } from '../guide';
import { closeSheet, h, openSheet, sheetOpen, toast } from './dom';

/** A tutorial card is on screen now. */
export function guideCardOpen(): boolean {
  return sheetOpen() && !!document.querySelector('#sheet .guide-card');
}

/** The waiting tutorial card (one at a time, read once). */
export function openGuideCard(app: App, back?: () => void): void {
  const t = app.s.tutorial;
  const u = t.unread;
  if (!u) return;
  const close = () => {
    guideCardRead(app.s);
    app.changed();
  };
  // Several cards at once: "Got it" shows the next one, then whatever was open before.
  const after = () => {
    if (t.unread && !app.battle) openGuideCard(app, back);
    else back?.();
  };
  const next = t.queue?.length ? '' : guideObjective(app.s, app.pois);
  openSheet(u.title, h('div', { class: 'place guide guide-card' },
    h('p', null, u.text),
    next ? h('p', { class: 'quest-status' }, `🎓 ${next}`) : null,
    h('button', { class: 'btn primary', onclick: () => { closeSheet(); close(); after(); } }, t.queue?.length ? 'Next' : 'Got it'),
  ), () => { close(); after(); }, { modal: true }); // a tap on the map (e.g. on the place just reached) must not throw it away
}

let skipArmed = 0;

/** Tutorial panel: the current objective, and a way out. */
export function openGuide(app: App): void {
  const s = app.s;
  const body = h('div', { class: 'place guide' },
    h('p', { class: 'muted' }, `Tutorial · step ${s.tutorial.step + 1} of ${GUIDE_STEPS.length}. Act I of the story opens when it ends.`),
    h('p', { class: 'quest-status' }, guideObjective(s, app.pois)),
    // The last card again, in case it was closed too fast.
    s.tutorial.last ? h('div', { class: 'quest-card' }, h('b', null, s.tutorial.last.title), h('p', null, s.tutorial.last.text)) : null,
    h('button', {
      class: 'btn ghost small',
      onclick: () => {
        if (Date.now() - skipArmed > 4000) {
          skipArmed = Date.now();
          return toast('Tap again to skip the tutorial.');
        }
        skipGuide(s);
        app.changed();
        app.renderAll();
        closeSheet();
        toast('Tutorial skipped. The story is open: 📜 Quests → Story.');
      },
    }, 'Skip the tutorial'),
  );
  openSheet('🎓 Tutorial', body);
}
