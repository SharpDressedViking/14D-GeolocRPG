import { getLang } from '../i18n';
import type { App } from '../app';
import { currentStep, stepProgress } from '../campaign';
import { GUIDE_STEPS, guideObjective } from '../guide';
import { questStatus } from '../quests';
import { activeTrack, STORY_TRACK, trackTarget } from '../tracking';
import { distance, formatDistance } from '../util';
import { $, h } from './dom';
import { openGuide } from './guide';
import { openQuests } from './panels';
import { openStory } from './story';

/** Title and objective line of the active mission, or null when there is none. */
export function trackerInfo(app: App): { title: string; text: string; open: () => void } | null {
  const s = app.s;
  const id = activeTrack(s);
  if (!id) return null;
  if (id === 'tutorial') {
    return { title: `🎓 Tutorial ${s.tutorial.step + 1}/${GUIDE_STEPS.length}`, text: guideObjective(s, app.pois), open: () => openGuide(app) };
  }
  if (id === STORY_TRACK) {
    const step = currentStep(s);
    if (!step) return null;
    return { title: `📣 ${step.title}`, text: stepProgress(s), open: () => openStory(app) };
  }
  const q = s.quests.find((x) => x.id === id);
  return q ? { title: `📜 ${q.title}`, text: questStatus(q), open: () => openQuests(app) } : null;
}

/** Active objective bar at the top of the map, under the HUD (user, 20/12). Tap = open that mission. */
export function renderTracker(app: App): void {
  const el = $('#tracker');
  const info = app.battle ? null : trackerInfo(app);
  const t = info && app.pos ? trackTarget(app.s, app.pos, app.allPois()) : null;
  const dist = t && app.pos ? formatDistance(Math.round(distance(app.pos, t) / 10) * 10) : '';
  const key = info ? `${getLang()}|${info.title}|${info.text}|${dist}` : '';
  $('#game').classList.toggle('has-tracker', !!info);
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  if (!info) {
    el.replaceChildren();
    el.classList.add('hidden');
    return;
  }
  const main = h('div', { class: 'tracker-main' },
    h('div', { class: 'tracker-title' }, info.title),
    h('div', { class: 'tracker-text' }, info.text));
  el.replaceChildren(...(dist ? [main, h('div', { class: 'tracker-dist' }, `🎯 ${dist}`)] : [main]));
  el.onclick = () => { if (!app.battle) info.open(); };
  el.classList.remove('hidden');
}
