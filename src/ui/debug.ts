import type { App } from '../app';
import { baseShareXp, gainXp } from '../character';
import { resetStoryDay } from '../campaign';
import { STEPS_PER_DAY } from '../data/campaign';
import { rollEncounter } from '../combat';
import { respawnAll } from '../spawns';
import { GEAR_IDS } from '../data/items';
import { grantGear, makeGear } from '../gear';
import { addLog, party } from '../state';
import { distance, formatDistance, pick } from '../util';
import { nextDailyGoal, WALK } from '../walk';
import { $, h, toast } from './dom';

const WALK_MS = 1.39; // 5 km/h in m/s
const TICK = 250;
let holdTimer: number | undefined;
let infoEl: HTMLElement | null = null;

function startHold(app: App, north: number, east: number): void {
  stopHold();
  const step = () => {
    const m = WALK_MS * app.s.settings.simSpeed * (TICK / 1000);
    app.simStep(north * m, east * m);
  };
  step();
  holdTimer = window.setInterval(step, TICK);
}
function stopHold(): void {
  clearInterval(holdTimer);
  holdTimer = undefined;
}

function padBtn(app: App, label: string, n: number, e: number): HTMLElement {
  const b = h('button', { class: 'pad-btn' }, label);
  b.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    b.setPointerCapture(ev.pointerId);
    startHold(app, n, e);
  });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(t, stopHold);
  return b;
}

export function renderDebug(app: App): void {
  const root = $('#debug');
  if (!app.s.settings.debug) {
    stopHold();
    root.classList.add('hidden');
    root.replaceChildren();
    infoEl = null;
    return;
  }
  root.classList.remove('hidden');
  if (!infoEl) {
    infoEl = h('div', { class: 'dbg-info' });
    const s = app.s;
    const speeds = [1, 5, 20];
    const speedBtn = h('button', { class: 'dbg-btn' }, `${s.settings.simSpeed}×`);
    speedBtn.onclick = () => {
      s.settings.simSpeed = speeds[(speeds.indexOf(s.settings.simSpeed) + 1) % speeds.length];
      speedBtn.textContent = `${s.settings.simSpeed}×`;
      app.changed();
    };
    const d = 0.7071;
    const pad = h(
      'div',
      { class: 'pad' },
      padBtn(app, '↖', d, -d), padBtn(app, '↑', 1, 0), padBtn(app, '↗', d, d),
      padBtn(app, '←', 0, -1), speedBtn, padBtn(app, '→', 0, 1),
      padBtn(app, '↙', -d, -d), padBtn(app, '↓', -1, 0), padBtn(app, '↘', -d, d),
    );
    const btn = (label: string, fn: () => void) => h('button', { class: 'dbg-btn', onclick: fn }, label);
    const tools = h(
      'div',
      { class: 'dbg-tools' },
      btn('⚔️ Fight', () => app.startEncounter(rollEncounter(s))),
      btn('👾 Respawn', () => {
        if (!app.pos) return;
        respawnAll(s, app.pos);
        app.changed();
        toast('New enemies around you.');
      }),
      btn('☠️ Reveal zones', () => {
        for (const z of s.zones.list) z.found = true;
        app.changed();
        toast(`${s.zones.list.length} zones today in the explored area.`);
      }),
      btn('⏱️ Cooldowns', () => {
        s.cooldowns = {};
        s.tavernOffers = {};
        if (s.base) s.base.movedAt = null;
        app.changed();
        toast('All cooldowns cleared (Base can move again).');
      }),
      btn('🎁 Gear', () => {
        // One random piece of each suffix rarity, to try the rarity system before drops exist.
        const got = (['brand', 'limited', 'numbered'] as const).map((r) => grantGear(s, makeGear(pick(GEAR_IDS), r, s.player.level)));
        for (const g of got) addLog(s, `Debug: ${g}`);
        app.changed();
        toast(got.join(', '));
      }),
      btn('🪙 +100', () => {
        s.coins += 100;
        app.changed();
      }),
      btn('⭐ +50 XP', () => {
        for (const m of [...party(s).flatMap((c) => gainXp(c, 50)), ...baseShareXp(s, 50)]) {
          addLog(s, m);
          toast(m);
        }
        app.changed();
      }),
      btn('📣 Reset story day', () => {
        // Zeroes today's story step counter (testing the campaign without waiting for midnight).
        resetStoryDay(s);
        app.changed();
        toast(`Story: day counter reset, ${STEPS_PER_DAY} steps available.`);
      }),
      btn('😖 Unhumiliate', () => {
        if (s.humiliatedUntil) s.humiliatedUntil = Date.now();
        app.changed();
      }),
      btn(app.poiStatus === 'fake' ? '🗺️ Real POIs' : '🧪 Fake POIs', () => {
        if (app.poiStatus === 'fake') app.useRealPois();
        else app.useFakePois();
        root.replaceChildren();
        infoEl = null;
        renderDebug(app);
      }),
    );
    const collapse = h('button', { class: 'dbg-toggle' }, '🐞');
    const body = h('div', { class: 'dbg-body' }, pad, tools, infoEl);
    collapse.onclick = () => body.classList.toggle('hidden');
    root.replaceChildren(collapse, body);
  }
  const w = app.s.walk;
  const pos = app.pos;
  infoEl.replaceChildren(
    h('div', null, pos ? `${pos.lat.toFixed(5)}, ${pos.lon.toFixed(5)} ±${Math.round(pos.accuracy)}m` : 'no position'),
    h('div', null, `Walked ${formatDistance(w.total)} · next find roll in ${Math.ceil(WALK.rollEvery - w.sinceRoll)} m`),
    h('div', null, `Spawns: ${app.s.spawns.length}${pos && app.s.spawns.length ? ` · nearest ${formatDistance(Math.min(...app.s.spawns.map((sp) => distance(pos, sp))))}` : ''} · zones ${app.s.zones.list.filter((z) => z.found).length}/${app.s.zones.list.length} found`),
    h('div', null, `Today ${formatDistance(nextDailyGoal(app.s)?.today ?? w.today)} · next goal ${nextDailyGoal(app.s) ? formatDistance(nextDailyGoal(app.s)!.metres) : 'done'}`),
    h('div', null, `Places: ${app.pois.length} (${app.poiStatus}) · tap map = teleport`),
  );
}
