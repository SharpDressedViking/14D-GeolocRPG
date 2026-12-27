import { abilityCost } from '../combat';
import { maxStats } from '../character';
import { CLASSES, STAT_POINTS_PER_LEVEL, TALENT_EVERY } from '../data/classes';
import { ABILITIES, coneRoot, coneTalents, HEX, hexDistance } from '../data/talents';
import { STATS, STAT_IDS } from '../data/stats';
import type { AttrId, Attributes, Character, ClassId } from '../types';
import { h } from './dom';

/** Bar scale for stats: starting values go up to 10, but they keep growing with points. */
const STAT_BAR_MAX = 10;

/** One row per stat: icon, name, value bar and what the stat does. */
export function statRows(
  attrs: Attributes,
  opts: { start?: Attributes; onPlus?: (id: AttrId) => void; explain?: boolean; bonus?: Partial<Attributes> } = {},
): HTMLElement {
  const total = (id: AttrId) => attrs[id] + (opts.bonus?.[id] ?? 0);
  const max = Math.max(STAT_BAR_MAX, ...STAT_IDS.map(total));
  const sorted = [...STAT_IDS].sort((x, y) => total(y) - total(x));
  return h(
    'div',
    { class: 'stat-rows' },
    STAT_IDS.map((id) => {
      const st = STATS[id];
      const gear = opts.bonus?.[id] ?? 0;
      const v = attrs[id] + gear;
      const gained = opts.start ? attrs[id] - opts.start[id] : 0;
      const top = sorted.indexOf(id) < 2;
      return h(
        'div',
        { class: `stat-row${top ? ' top' : ''}` },
        h(
          'div',
          { class: 'stat-head' },
          h('span', { class: 'stat-name', title: st.dnd }, `${st.icon} ${st.name}`),
          h('span', { class: 'stat-bar' }, h('span', { class: 'stat-fill', style: `width:${Math.round((v / max) * 100)}%` })),
          h('span', { class: 'stat-val' }, String(v), gained > 0 ? h('small', null, ` +${gained}`) : null, gear ? h('small', { class: 'gear-bonus', title: 'from accessory' }, ` +${gear}`) : null),
          opts.onPlus ? h('button', { class: 'btn small plus', onclick: () => opts.onPlus!(id) }, '+') : null,
        ),
        // One text per effect: joined, a translation pattern could match across several of them.
        opts.explain === false ? null : h('div', { class: 'stat-effects' }, st.effects.flatMap((e, i) => (i ? [' · ', e] : [e]))),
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
    talents: [coneRoot(classId).id],
    talentPoints: 0,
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
    h('div', { class: 'class-effect' }, c.effect),
    h('div', { class: 'cd-pros' }, h('div', null, h('b', null, '👍 '), c.strengths), h('div', null, h('b', null, '👎 '), c.weaknesses)),
    h('h3', null, 'Resources at level 1'),
    res('🎩', 'Dignity', m.dignity, 'dignity', 'Your health. At 0 you are out.'),
    res('☕', 'Caffeine', m.caffeine, 'caffeine', 'Pays for energetic abilities.'),
    res('🧘', 'Patience', m.patience, 'patience', 'Pays for social and healing abilities.'),
    h('h3', null, 'Stats'),
    h('p', { class: 'muted small' }, `Highlighted: the class's best two. You get +${STAT_POINTS_PER_LEVEL} points to spend every level, on any stat (Party screen).`),
    statRows(c.attrs),
    h('h3', null, 'Starting ability'),
    (() => {
      const root = coneRoot(id);
      const def = ABILITIES[root.id];
      const cost = abilityCost(ch, root.id);
      const costTxt = [cost.caffeine ? `☕${cost.caffeine}` : '', cost.patience ? `🧘${cost.patience}` : '', def.cost.dignityPct ? `🎩${def.cost.dignityPct}%` : cost.dignity ? `🎩${cost.dignity}` : '']
        .filter(Boolean)
        .join(' ');
      return h(
        'div',
        { class: 'cd-root' },
        h('div', null, h('b', null, `⚡ ${def.name}`), h('span', { class: 'cost' }, ` ${costTxt}`)),
        h('div', { class: 'muted small' }, def.desc + (def.scale ? ` Scales with ${STATS[def.scale].name}.` : '')),
      );
    })(),
    h('h3', null, 'Talent cone'),
    h('p', { class: 'muted small' }, `1 talent point every ${TALENT_EVERY} levels. Each ring opens with any one talent of the ring before it. ⚡ ability · 🔸 passive.`),
    h(
      'div',
      { class: 'cd-cone' },
      [2, 3, 4].map((r) =>
        h('div', { class: 'cd-ring' }, h('span', { class: 'cd-lv' }, `Ring ${r}`), ' ',
          coneTalents(id).filter((x) => x.ring === r).map((x) => h('span', { class: 'cd-talent', title: x.desc }, `${x.kind === 'active' ? '⚡' : '🔸'} ${x.name}`)),
        ),
      ),
    ),
    h(
      'p',
      { class: 'muted small' },
      (() => {
        const near = HEX.filter((x) => hexDistance(id, x) === 1).map((x) => CLASSES[x].name);
        const opp = HEX.find((x) => hexDistance(id, x) === 3)!;
        return `Can also learn from ${near.join(' and ')} (1 point each) and the two classes beyond them (2 points). Never from ${CLASSES[opp].name}, the opposite class.`;
      })(),
    ),
  );
}
