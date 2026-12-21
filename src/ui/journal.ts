import { getLang } from '../i18n';
import type { App } from '../app';
import { CLASSES } from '../data/classes';
import { ENEMIES } from '../data/enemies';
import { enemiesDefeated } from '../journal';
import { formatDistance } from '../util';
import { localDay } from '../walk';
import { h, openSheet } from './dom';

/** Walking ranks, by lifetime km. Purely cosmetic. */
const RANKS: [number, string][] = [
  [0, 'Sofa Dweller'],
  [1, 'Pavement Apprentice'],
  [5, 'Crosswalk Journeyman'],
  [15, 'Seasoned Commuter'],
  [40, 'Tram Line Veteran'],
  [100, 'Ring Road Legend'],
  [250, 'Mythical Pedestrian'],
];

function rank(km: number): { name: string; next?: number } {
  let i = 0;
  while (i + 1 < RANKS.length && km >= RANKS[i + 1][0]) i++;
  return { name: RANKS[i][1], next: RANKS[i + 1]?.[0] };
}

function tile(icon: string, value: string | number, label: string): HTMLElement {
  return h('div', { class: 'jr-tile' }, h('div', { class: 'jr-icon' }, icon), h('div', { class: 'jr-val' }, String(value)), h('div', { class: 'jr-label' }, label));
}

export function openJournal(app: App): void {
  const s = app.s;
  const j = s.journal;
  const km = j.metres / 1000;
  const r = rank(km);
  const days = Math.max(1, Math.round((Date.now() - s.createdAt) / 86_400_000));
  const today = s.walk.day === localDay(Date.now()) ? s.walk.today : 0;
  const fights = j.fightsWon + j.fightsLost + j.fled;
  const winRate = fights ? `${Math.round((j.fightsWon / fights) * 100)}%` : '–';

  const kinds = Object.values(ENEMIES);
  const seen = kinds.filter((e) => j.defeated[e.id]);
  const bestiary = seen
    .slice()
    .sort((a, b) => j.defeated[b.id] - j.defeated[a.id] || a.tier - b.tier)
    .map((e) => h('div', { class: 'jr-beast' }, h('span', { class: 'jr-beast-icon' }, e.icon), h('span', { class: 'jr-beast-name' }, e.name, e.boss ? h('small', null, ' boss') : null), h('b', null, `×${j.defeated[e.id]}`)));
  const unknown = kinds.length - seen.length;

  const body = h(
    'div',
    { class: 'journal' },
    h('div', { class: 'jr-head' },
      h('div', { class: 'jr-title' }, `${CLASSES[s.player.classId].icon} The Chronicles of ${s.player.name}`),
      h('div', { class: 'muted small' }, `Lv ${s.player.level} ${CLASSES[s.player.classId].name} · adventuring for ${days} day${days === 1 ? '' : 's'}`),
      h('div', { class: 'jr-rank' }, `🏅 ${r.name}`, r.next ? h('small', null, ` · next rank at ${r.next} km`) : null),
    ),
    h('h3', { class: 'jr-sec' }, 'On foot'),
    h('div', { class: 'jr-grid' },
      tile('🚶', formatDistance(j.metres), 'walked'),
      tile('📅', formatDistance(today), 'today'),
      tile('🏆', formatDistance(j.bestDay), 'best day'),
      tile('🗓️', j.days, 'days out'),
      tile('📍', j.places.length, 'places visited'),
      tile('🔎', j.finds, 'lucky finds'),
    ),
    h('h3', { class: 'jr-sec' }, 'In battle'),
    h('div', { class: 'jr-grid' },
      tile('⚔️', j.fightsWon, 'fights won'),
      tile('💀', enemiesDefeated(s), 'enemies beaten'),
      tile('👑', j.bosses, 'bosses'),
      tile('☠️', j.zonesCleared, 'zones cleared'),
      tile('😖', j.fightsLost, 'humiliations'),
      tile('🏃', j.fled, 'tactical exits'),
    ),
    h('p', { class: 'muted small jr-note' }, `Win rate ${winRate}.`),
    h('h3', { class: 'jr-sec' }, 'Business'),
    h('div', { class: 'jr-grid' },
      tile('📜', j.questsDone, 'quests done'),
      tile('🪙', j.coinsEarned, 'coins earned'),
      tile('👥', s.companions.length, 'companions'),
    ),
    h('h3', { class: 'jr-sec' }, `Bestiary · ${seen.length}/${kinds.length}`),
    bestiary.length ? h('div', { class: 'jr-bestiary' }, bestiary) : h('p', { class: 'muted small' }, 'Nobody defeated yet. The streets are waiting.'),
    unknown ? h('p', { class: 'muted small jr-note' }, `❔ ${unknown} more to discover.`) : h('p', { class: 'jr-note' }, '🏆 Bestiary complete!'),
    h('p', { class: 'muted small jr-note' }, `Kept since ${new Date(j.since).toLocaleDateString(getLang())}. Walking in debug mode doesn't count.`),
  );
  openSheet('📖 Journal', body);
}
