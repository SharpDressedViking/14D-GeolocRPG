import { getLang } from '../i18n';
import type { App } from '../app';
import { maxStats, xpToNext } from '../character';
import { CLASSES, MAX_LEVEL } from '../data/classes';
import { PLACES } from '../data/places';
import { isHumiliated, party } from '../state';
import { distance, formatDistance, formatDuration } from '../util';
import { WALK, nextDailyGoal } from '../walk';
import { $, bar, h } from './dom';
import { charIcon, openPlace, shortName } from './panels';
import { openStory, openStoryCard, storyHudText } from './story';
import { guideStep } from '../guide';
import { storyStatus } from '../campaign';
import { activeTrack, STORY_TRACK } from '../tracking';

const GPS_TEXT: Record<string, string> = {
  off: '',
  waiting: '📡 Waiting for GPS…',
  denied: '⚠️ GPS permission denied. Enable location, or use Debug mode.',
  unavailable: '⚠️ GPS unavailable. Try outdoors, or use Debug mode.',
  insecure: '⚠️ GPS needs HTTPS. Use Debug mode here.',
};

/** GPS status line for real-GPS mode, or '' when all is well. */
function gpsBanner(app: App): string {
  const st = app.gpsStatus;
  if (st !== 'ok' && st !== 'waiting') return GPS_TEXT[st] ?? '';
  const f = app.realFix;
  if (!f) {
    const waited = Date.now() - app.gpsSince;
    return waited > 30000
      ? '⚠️ No GPS fix yet: still showing your last known position. Check that location is on (high accuracy) and allowed for the app.'
      : '📡 Waiting for GPS… (showing your last known position)';
  }
  if (f.accuracy > WALK.maxAccuracy) return `📡 Weak GPS signal (±${Math.round(f.accuracy)} m): position approximate, walking not counted.`;
  return '';
}

export function renderHud(app: App): void {
  const s = app.s;
  const p = s.player;
  const m = maxStats(p);
  const hud = $('#hud');
  const xpLine = p.level >= MAX_LEVEL ? 'MAX' : `${p.xp}/${xpToNext(p.level)} XP`;
  hud.replaceChildren(
    ...([
    h(
      'div',
      { class: 'hud-top' },
      h('div', { class: 'hud-name' }, `${CLASSES[p.classId].icon} ${p.name}`, h('span', { class: 'lvl' }, ` Lv ${p.level}`), h('span', { class: 'xp' }, ` · ${xpLine}`), p.statPoints > 0 ? h('span', { class: 'lvl' }, ` · ✨${p.statPoints}`) : null, p.talentPoints > 0 ? h('span', { class: 'lvl' }, ` · 🌳${p.talentPoints}`) : null, s.companions.some((c) => !c.unique && (c.statPoints > 0 || c.talentPoints > 0)) ? h('span', { class: 'lvl', title: 'Companions have points to spend (Party)' }, ' · 👥✨') : null),
      h('div', { class: 'hud-coins' }, `🪙 ${s.coins}`),
    ),
    h(
      'div',
      { class: 'hud-bars' },
      bar(p.cur.dignity, m.dignity, 'dignity', `🎩 ${Math.floor(p.cur.dignity)}/${m.dignity}`),
      bar(p.cur.caffeine, m.caffeine, 'caffeine', `☕ ${Math.floor(p.cur.caffeine)}/${m.caffeine}`),
      bar(p.cur.patience, m.patience, 'patience', `🧘 ${Math.floor(p.cur.patience)}/${m.patience}`),
    ),
    walkLine(s),
    s.companions.length
      ? h(
          'div',
          { class: 'hud-party' },
          party(s)
            .slice(1)
            .map((c) => {
              const cm = maxStats(c);
              return h('div', { class: 'mini' }, h('span', null, `${charIcon(c)} ${shortName(c)}`), bar(c.cur.dignity, cm.dignity, 'dignity thin', ' '));
            }),
        )
      : null,
    ].filter(Boolean) as HTMLElement[]),
  );

  // status banners — fixed order per DES-46: save failed, GPS, Humiliated, offline/stale places
  const banners: HTMLElement[] = [];
  if (app.saveFailed) {
    banners.push(h('div', { class: 'banner save-failed' }, '⚠️ Game not saved. Free some space on this device.'));
  }
  if (!s.settings.debug) {
    const gpsMsg = gpsBanner(app);
    if (gpsMsg) banners.push(h('div', { class: 'banner' }, gpsMsg));
  }
  if (isHumiliated(s)) {
    banners.push(h('div', { class: 'banner humiliated' }, `😖 Humiliated. Rest at a tavern, or wait ${formatDuration(s.humiliatedUntil! - Date.now())}.`));
  }
  if (!app.online) {
    banners.push(h('div', { class: 'banner subtle' }, app.pois.length ? '📴 Offline: map and places from your last visit. Fights, shops and quests still work.' : '📴 Offline: no saved places here. Wandering enemies still work.'));
  } else if (app.poiStatus === 'stale') {
    banners.push(h('div', { class: 'banner subtle' }, '🗺️ Places from your last visit (map server busy, retrying).'));
  }
  if (app.poiStatus === 'loading') banners.push(h('div', { class: 'banner subtle' }, '🗺️ Looking for places nearby…'));
  const bannerEl = $('#banners');
  const bkey = banners.map((b) => b.textContent).join('|');
  if (bannerEl.dataset.key !== bkey) {
    bannerEl.dataset.key = bkey;
    bannerEl.replaceChildren(...banners);
  }

  // nearby places in range
  const near = $('#nearby');
  const inRange = app.allPois().filter((p) => app.inRange.has(p.id));
  // The tutorial objective and an active story step are in the tracker at the top (src/ui/tracker.ts).
  const story = storyLine(app);
  const key = getLang() + '|' + inRange.map((p) => p.id).join(',') + '|' + (story?.textContent ?? '');
  if (near.dataset.key === key) return;
  near.dataset.key = key;
  if ((app.pos && inRange.length) || story) {
    near.replaceChildren(
      ...(story ? [story] : []),
      ...(app.pos ? inRange : [])
        .sort((a, b) => distance(app.pos!, a) - distance(app.pos!, b))
        .map((poi) => h('button', { class: 'chip', onclick: () => openPlace(app, poi) }, `${PLACES[poi.type].icon} ${poi.name}`)),
    );
    near.classList.remove('hidden');
  } else {
    near.replaceChildren();
    near.classList.add('hidden');
  }
}

/** Story nudge under the walk bar: only when there is something to do or read. */
function storyLine(app: App): HTMLElement | null {
  const s = app.s;
  if (guideStep(s)) return null;
  if (!s.campaign.unread && storyStatus(s).kind === 'active' && activeTrack(s) === STORY_TRACK) return null;
  const text = storyHudText(app);
  if (!text) return null;
  const card = !!s.campaign.unread || s.campaign.pendingChoice !== null;
  return h('button', { class: 'chip chip-story', onclick: () => (card ? openStoryCard(app) : openStory(app)) }, text);
}

function walkLine(s: App['s']): HTMLElement {
  const g = nextDailyGoal(s);
  const km = (m: number) => (m / 1000).toFixed(1);
  const text = g ? `🚶 Today ${km(g.today)} / ${km(g.metres)} km` : `🚶 Today ${formatDistance(s.walk.today)} · daily goals done ✓`;
  const pct = g ? Math.min(100, (g.today / g.metres) * 100) : 100;
  return h('div', { class: 'hud-walk' }, h('div', { class: 'hud-walk-fill', style: `width:${pct}%` }), h('span', null, text));
}
