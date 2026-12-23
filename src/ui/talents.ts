import type { App } from '../app';
import { canLearn, hasTalent, learnTalent } from '../character';
import { abilityCost } from '../combat';
import { CLASSES } from '../data/classes';
import { STATS } from '../data/stats';
import { ABILITIES, coneCost, coneTalents, HEX, type TalentDef } from '../data/talents';
import type { Character, ClassId } from '../types';
import { h, pushSheet, toast } from './dom';

const SVG = 'http://www.w3.org/2000/svg';
function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, ...kids: (SVGElement | string)[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const k of kids) el.append(k);
  return el;
}

function costLabel(own: ClassId, cone: ClassId): string {
  const c = coneCost(own, cone);
  if (own === cone) return 'Your cone · 1 point each';
  return c === null ? 'Opposite class · forbidden' : `${c} point${c > 1 ? 's' : ''} each`;
}

/** The hexagon: 6 cones around the centre, coloured by cost. Tap a cone to open it. */
function hexagon(c: Character, selected: ClassId, onPick: (cone: ClassId) => void): SVGSVGElement {
  const R = 100;
  const svg = s('svg', { viewBox: '-112 -112 224 224', class: 'hex' });
  HEX.forEach((cone, k) => {
    const mid = ((-90 + 60 * k) * Math.PI) / 180;
    const a1 = mid - Math.PI / 6;
    const a2 = mid + Math.PI / 6;
    const cost = coneCost(c.classId, cone);
    const cls = cone === c.classId ? 'own' : cost === 1 ? 'near' : cost === 2 ? 'far' : 'banned';
    const learned = coneTalents(cone).filter((t) => hasTalent(c, t.id)).length;
    const g = s(
      'g',
      { class: `cone ${cls}${cone === selected ? ' sel' : ''}` },
      s('path', { d: `M0 0 L${R * Math.cos(a1)} ${R * Math.sin(a1)} L${R * Math.cos(a2)} ${R * Math.sin(a2)} Z` }),
      s('text', { x: 62 * Math.cos(mid), y: 62 * Math.sin(mid) - 2, class: 'cone-icon' }, CLASSES[cone].icon),
      s('text', { x: 62 * Math.cos(mid), y: 62 * Math.sin(mid) + 16, class: 'cone-count' }, `${learned}/10`),
    );
    g.addEventListener('click', () => onPick(cone));
    svg.append(g);
  });
  return svg;
}

function node(app: App, c: Character, t: TalentDef, editable: boolean, refresh: () => void): HTMLElement {
  const owned = hasTalent(c, t.id);
  const chk = canLearn(c, t.id);
  const ab = ABILITIES[t.id];
  let costTxt = '';
  if (ab) {
    const cost = abilityCost(c, t.id);
    costTxt = [cost.caffeine ? `☕${cost.caffeine}` : '', cost.patience ? `🧘${cost.patience}` : '', ab.cost.dignityPct ? `🎩${ab.cost.dignityPct}%` : cost.dignity ? `🎩${cost.dignity}` : ''].filter(Boolean).join(' ');
  }
  const state = owned ? 'owned' : chk.ok ? 'ready' : 'locked';
  return h(
    'div',
    { class: `talent ${state}` },
    h('div', { class: 't-head' }, h('span', { class: 't-kind' }, t.kind === 'active' ? '⚡' : '🔸'), h('b', null, t.name), costTxt ? h('span', { class: 'cost' }, ` ${costTxt}`) : null),
    h('div', { class: 't-desc' }, t.desc + (ab?.scale ? ` Scales with ${STATS[ab.scale].name}.` : '')),
    owned
      ? h('div', { class: 't-state' }, '✓ Learned')
      : editable && chk.ok
        ? h('button', {
            class: 'btn small primary',
            onclick: () => {
              if (learnTalent(c, t.id)) {
                toast(`${c.name} learned ${t.name}!`);
                app.changed();
                refresh();
              }
            },
          }, `Learn (${chk.cost} pt${chk.cost! > 1 ? 's' : ''})`)
        : h('div', { class: 't-state' }, chk.reason ?? ''),
  );
}

export function openTalents(app: App, c: Character, editable: boolean, cone: ClassId = c.classId, onBack?: () => void): void {
  // Opens on top of the character sheet; learning a talent or switching cone rebuilds it in place.
  const wrap = h('div');
  let shown = cone;
  const refresh = (next: ClassId = shown) => {
    shown = next;
    const talents = coneTalents(next);
    const rings = [1, 2, 3, 4].map((r) => talents.filter((t) => t.ring === r));
    wrap.replaceChildren(h('div', { class: 'talents' },
      h('div', { class: 'tp' }, `${c.talentPoints} talent point${c.talentPoints === 1 ? '' : 's'} · +1 every 3 levels`),
      hexagon(c, next, (n) => refresh(n)),
      h('div', { class: 'hex-legend muted small' }, 'Gold: your cone · Green: neighbours, 1 point · Orange: 2 points · Grey: opposite, forbidden. A cone opens from its centre talent.'),
      h('h3', { class: 'cone-title' }, `${CLASSES[next].icon} ${CLASSES[next].name}`, h('div', { class: 'muted small' }, costLabel(c.classId, next))),
      rings.map((list, i) => h('div', { class: 'ring' }, h('div', { class: 'ring-label' }, i ? `Ring ${i + 1} · after any Ring ${i} talent` : `Ring ${i + 1}`), h('div', { class: 'ring-nodes' }, list.map((t) => node(app, c, t, editable, () => refresh()))))),
    ));
  };
  refresh(cone);
  pushSheet(`🌳 Talents · ${c.name}`, wrap, onBack);
}
