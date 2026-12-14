import { abilityCost } from '../combat';
import { maxStats } from '../character';
import { ABILITIES, ABILITY_UNLOCK_LEVELS, CLASSES, STAT_POINTS_PER_LEVEL } from '../data/classes';
import { STATS, STAT_IDS } from '../data/stats';
import type { AttrId, Attributes, Character, ClassId } from '../types';
import { h } from './dom';

/** Bar scale for stats: starting values go up to 10, but they keep growing with points. */
const STAT_BAR_MAX = 10;

/** One row per stat: icon, name, value bar and what the stat does. */
export function statRows(
  attrs: Attributes,
  opts: { start?: Attributes; onPlus?: (id: AttrId) => void; explain?: boolean } = {},
): HTMLElement {
  const max = Math.max(STAT_BAR_MAX, ...STAT_IDS.map((id) => attrs[id]));
  const sorted = [...STAT_IDS].sort((x, y) => attrs[y] - attrs[x]);
  return h(
    'div',
    { class: 'stat-rows' },
    STAT_IDS.map((id) => {
      const st = STATS[id];
      const v = attrs[id];
      const gained = opts.start ? v - opts.start[id] : 0;
      const top = sorted.indexOf(id) < 2;
      return h(
        'div',
        { class: `stat-row${top ? ' top' : ''}` },
        h(
          'div',
          { class: 'stat-head' },
          h('span', { class: 'stat-name', title: st.dnd }, `${st.icon} ${st.name}`),
          h('span', { class: 'stat-bar' }, h('span', { class: 'stat-fill', style: `width:${Math.round((v / max) * 100)}%` })),
          h('span', { class: 'stat-val' }, String(v), gained > 0 ? h('small', null, ` +${gained}`) : null),
          opts.onPlus ? h('button', { class: 'btn small plus', onclick: () => opts.onPlus!(id) }, '+') : null,
        ),
        opts.explain === false ? null : h('div', { class: 'stat-effects' }, st.effects.join(' · ')),
      );
    }),
  );
}

function blank(classId: ClassId): Character {
  return {
    id: '',
    name: '',
    classId,
    level: 1,
    xp: 0,
    cur: { dignity: 0, caffeine: 0, patience: 0 },
    attrs: { ...CLASSES[classId].attrs },
    statPoints: 0,
    weapon: null,
    accessory: null,
  };
}

/** Small selectable tile for the class picker. */
export function classTile(id: ClassId, selected: boolean, onclick: () => void): HTMLElement {
  const c = CLASSES[id];
  return h(
    'button',
    { class: `class-tile${selected ? ' selected' : ''}`, onclick },
    h('div', { class: 'class-icon' }, c.icon),
    h('div', { class: 'class-name' }, c.name),
    h('div', { class: 'class-role' }, c.role),
  );
}

/** Full card explaining a class: role, playstyle, resources, stats, abilities. */
export function classDetail(id: ClassId): HTMLElement {
  const c = CLASSES[id];
  const ch = blank(id);
  const m = maxStats(ch);
  const res = (icon: string, label: string, v: number, cls: string, hint: string) =>
    h(
      'div',
      { class: 'res-row' },
      h('span', { class: 'res-label' }, `${icon} ${label}`),
      h('span', { class: `bar thin ${cls}` }, h('span', { class: 'bar-fill', style: `width:${Math.min(100, Math.round((v / 130) * 100))}%` }), h('span', { class: 'bar-text' }, String(v))),
      h('small', { class: 'res-hint' }, hint),
    );
  return h(
    'div',
    { class: 'class-detail' },
    h('div', { class: 'cd-head' }, h('span', { class: 'cd-icon' }, c.icon), h('div', null, h('h2', null, c.name), h('div', { class: 'cd-role' }, c.role))),
    h('p', { class: 'cd-play' }, c.playstyle),
    h('div', { class: 'cd-pros' }, h('div', null, h('b', null, '👍 '), c.strengths), h('div', null, h('b', null, '👎 '), c.weaknesses)),
    h('h3', null, 'Resources at level 1'),
    res('🎩', 'Dignity', m.dignity, 'dignity', 'Your health. At 0 you are out.'),
    res('☕', 'Caffeine', m.caffeine, 'caffeine', 'Pays for energetic abilities.'),
    res('🧘', 'Patience', m.patience, 'patience', 'Pays for social and healing abilities.'),
    h('h3', null, 'Stats'),
    h('p', { class: 'muted small' }, `Highlighted: the class's best two. You get +${STAT_POINTS_PER_LEVEL} points to spend every level, on any stat (Party screen).`),
    statRows(c.attrs),
    h('h3', null, 'Abilities'),
    h(
      'ul',
      { class: 'cd-abilities' },
      c.abilities.map((ab, i) => {
        const def = ABILITIES[ab];
        const cost = abilityCost(ch, ab);
        const costTxt = [cost.caffeine ? `☕${cost.caffeine}` : '', cost.patience ? `🧘${cost.patience}` : '', def.cost.dignityPct ? `🎩${def.cost.dignityPct}%` : '']
          .filter(Boolean)
          .join(' ');
        return h(
          'li',
          null,
          h('div', null, h('b', null, def.name), h('span', { class: 'cd-lv' }, ` Lv ${ABILITY_UNLOCK_LEVELS[i]}`), h('span', { class: 'cost' }, ` ${costTxt}`)),
          h('div', { class: 'muted small' }, def.desc + (def.scale ? ` Scales with ${STATS[def.scale].name}.` : '')),
        );
      }),
    ),
  );
}
