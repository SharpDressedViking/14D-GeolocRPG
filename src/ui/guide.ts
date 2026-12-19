import type { App } from '../app';
import { GUIDE_STEPS, guideObjective, guideStep, skipGuide } from '../guide';
import { closeSheet, h, openSheet, toast } from './dom';

/** The waiting tutorial card (one at a time, read once). */
export function openGuideCard(app: App, back?: () => void): void {
  const t = app.s.tutorial;
  const u = t.unread;
  if (!u) return;
  const close = () => {
    t.unread = null;
    app.changed();
  };
  const next = guideObjective(app.s, app.pois);
  openSheet(u.title, h('div', { class: 'place guide' },
    h('p', null, u.text),
    next ? h('p', { class: 'quest-status' }, `🎓 ${next}`) : null,
    h('button', { class: 'btn primary', onclick: () => { closeSheet(); close(); back?.(); } }, 'Got it'),
  ), close);
}

/** HUD chip text while the tutorial runs. */
export function guideChipText(app: App): string | null {
  if (!guideStep(app.s)) return null;
  return `🎓 ${app.s.tutorial.step + 1}/${GUIDE_STEPS.length} · ${guideObjective(app.s, app.pois)}`;
}

let skipArmed = 0;

/** Tutorial panel: the current objective, and a way out. */
export function openGuide(app: App): void {
  const s = app.s;
  const body = h('div', { class: 'place guide' },
    h('p', { class: 'muted' }, `Tutorial · step ${s.tutorial.step + 1} of ${GUIDE_STEPS.length}. Act I of the story opens when it ends.`),
    h('p', { class: 'quest-status' }, guideObjective(s, app.pois)),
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
