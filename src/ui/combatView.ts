import { getLang, tr } from '../i18n';
import type { App } from '../app';
import { maxStats, unlockedAbilities } from '../character';
import {
  abilityCost, actionsPerRound, alive, canAfford, canFlee, current, find, fleeChance, hp, maxHp, STATUS_INFO, upcomingTurns,
  type Action, type Battle, type Combatant,
} from '../combat';
import { ABILITIES } from '../data/classes';
import { ENEMIES } from '../data/enemies';
import { ITEMS } from '../data/items';
import type { StatusId } from '../types';
import { bar, h } from './dom';

type Menu =
  | { kind: 'root' }
  | { kind: 'abilities' }
  | { kind: 'items' }
  | { kind: 'target'; side: 'enemy' | 'party'; make: (target: string) => Action; title: string };

let menu: Menu = { kind: 'root' };
let menuFor = '';
let lastBattle: Battle | null = null;

function statusIcons(c: Combatant): HTMLElement {
  const ids = Object.keys(c.statuses) as StatusId[];
  return h(
    'div',
    { class: 'statuses' },
    ids.map((id) =>
      h(
        'span',
        {
          class: 'status-chip',
          title: STATUS_INFO[id].name,
          onclick: (ev: Event) => {
            ev.stopPropagation(); // don't pick the card as a target
            openStatusLegend(c, id);
          },
        },
        STATUS_INFO[id].icon,
      ),
    ),
  );
}

function statusDesc(c: Combatant, id: StatusId): string {
  if (id === 'dugIn' && c.dugIn) return `Damage taken -${Math.round(c.dugIn * 100)}%`;
  return STATUS_INFO[id].desc;
}

/** Overlay legend for a fighter's statuses; the tapped one is highlighted. */
let legendFor: { battle: Battle; key: string; picked: StatusId } | null = null;

export function closeStatusLegend(): void {
  legendFor = null;
  document.getElementById('status-legend')?.remove();
}

function openStatusLegend(c: Combatant, picked: StatusId, battle: Battle | null = lastBattle): void {
  document.getElementById('status-legend')?.remove();
  legendFor = battle ? { battle, key: c.key, picked } : null;
  const close = () => {
    legendFor = null;
    wrap.remove();
  };
  const ids = Object.keys(c.statuses) as StatusId[];
  const turnsText = (id: StatusId) => {
    if (id === 'stunned') return 'next turn';
    // Statuses tick down at the end of the holder's own turns, "damage taken" debuffs on the applier's.
    const n = c.statuses[id] ?? 0;
    const src = c.statusSrc?.[id];
    const by = src && battle ? find(battle, src) : undefined;
    const whose = by && alive(by) && by !== c ? `${by.name}'s` : 'their';
    return n === 1 ? `ends after ${whose} next turn` : `ends after ${n} more of ${whose} turns`;
  };
  const wrap = h(
    'div',
    { id: 'status-legend', onclick: (ev: Event) => { if (ev.target === wrap) close(); } },
    h(
      'div',
      { class: 'sl-panel' },
      h('button', { class: 'sl-close', 'aria-label': 'Close', onclick: close }, '✕'),
      h('div', { class: 'sl-title' }, `${c.icon} ${c.name}`),
      ids.map((id) =>
        h(
          'div',
          { class: `sl-row${id === picked ? ' picked' : ''}` },
          h('span', { class: 'sl-icon' }, STATUS_INFO[id].icon),
          h(
            'div',
            { class: 'sl-text' },
            h('div', { class: 'sl-name' }, STATUS_INFO[id].name, h('span', { class: 'sl-turns' }, ` · ${turnsText(id)}`)),
            h('div', { class: 'sl-desc' }, statusDesc(c, id)),
          ),
        ),
      ),
    ),
  );
  // Outside #combat so it also sits above the tip card.
  (document.getElementById('combat')?.parentElement ?? document.body).append(wrap);
}

function card(app: App, b: Battle, c: Combatant, selectable: boolean): HTMLElement {
  const cur = current(b);
  const cls = ['fighter', c.side, isBoss(c) ? 'boss' : '', alive(c) ? '' : 'ko', cur?.key === c.key && b.phase !== 'over' ? 'active' : '', selectable ? 'selectable' : '']
    .filter(Boolean)
    .join(' ');
  const onclick = selectable && menu.kind === 'target' ? () => pickTarget(app, c.key) : undefined;
  const extra = c.char
    ? [
        bar(c.char.cur.caffeine, maxStats(c.char).caffeine, 'caffeine thin', `☕ ${Math.floor(c.char.cur.caffeine)}`),
        bar(c.char.cur.patience, maxStats(c.char).patience, 'patience thin', `🧘 ${Math.floor(c.char.cur.patience)}`),
      ]
    : [];
  return h(
    'div',
    { class: cls, onclick },
    isBoss(c) ? h('div', { class: 'f-boss' }, 'BOSS') : null,
    h('div', { class: 'f-icon' }, alive(c) ? c.icon : '💤'),
    h('div', { class: 'f-name' }, c.name, h('span', { class: 'lvl' }, ` Lv${c.level}`)),
    h('div', { class: 'f-speed', title: 'Actions per round (Commuter Reflexes)' }, `⚡ ×${actionsPerRound(c).toFixed(1)}`),
    bar(hp(c), maxHp(c), 'dignity', `🎩 ${Math.floor(hp(c))}/${maxHp(c)}`),
    ...extra,
    statusIcons(c),
  );
}

function isBoss(c: Combatant): boolean {
  const def = c.enemyId ? ENEMIES[c.enemyId] : undefined;
  return !!(def?.zoneBoss || def?.boss);
}

/** Enemy cards in display order: a boss stands in the middle of its team. */
function enemyOrder(list: Combatant[]): Combatant[] {
  const boss = list.find(isBoss);
  if (!boss || list.length < 3) return list;
  const rest = list.filter((e) => e !== boss);
  const mid = Math.floor(list.length / 2);
  return [...rest.slice(0, mid), boss, ...rest.slice(mid)];
}

/** Who acts next: the current actor, then the planned turns. Fast fighters show up more than once. */
function turnStrip(b: Battle): HTMLElement | null {
  if (b.phase === 'over') return null;
  const shortName = (c: Combatant) => {
    // "Veteran Pigeon B" -> "Pigeon B", "Gianna the Late" -> "Gianna".
    // Italian puts the noun first: "Piccione Veterano B" -> "Piccione B", "Il Padrino dei Piccioni" -> "Padrino".
    const it = getLang() === 'it';
    const words = (it ? tr(c.name).replace(/^(Il|Lo|La|I|Gli|Le|L') ?/, '') : c.name).split(' ');
    const tag = words.length > 1 && words[words.length - 1].length === 1 ? words.pop()! : '';
    const word = c.side === 'enemy' && !it ? words[words.length - 1] : words[0];
    return `${word.slice(0, 9)}${tag ? ` ${tag}` : ''}`;
  };
  return h(
    'div',
    { class: 'turn-strip' },
    h('span', { class: 'ts-label' }, 'Next:'),
    upcomingTurns(b, 7).map((c, i) => h('span', { class: `ts-chip ${c.side}${i === 0 ? ' now' : ''}` }, `${c.icon} ${shortName(c)}`)),
  );
}

function pickTarget(app: App, key: string): void {
  if (menu.kind !== 'target') return;
  const a = menu.make(key);
  menu = { kind: 'root' };
  app.combatAction(a);
}

function setMenu(app: App, m: Menu): void {
  menu = m;
  app.renderCombat();
}

/**
 * Keep the combat log scrolled to its newest line. Setting scrollTop once right after render is not enough:
 * the pixel icon swap (a MutationObserver, runs later) and line wrapping make the lines taller afterwards,
 * which left the last line half hidden. So re-pin whenever the lines change size (until the next render).
 */
let logObserver: ResizeObserver | null = null;
function pinLogToBottom(log: HTMLElement, lines: HTMLElement): void {
  const pin = () => { log.scrollTop = log.scrollHeight; };
  pin();
  logObserver?.disconnect();
  if (typeof ResizeObserver === 'undefined') {
    requestAnimationFrame(pin);
    return;
  }
  logObserver = new ResizeObserver(pin);
  logObserver.observe(lines);
  logObserver.observe(log);
}

export function renderCombat(app: App, el: HTMLElement, b: Battle): void {
  const actor = current(b);
  const turnKey = String(b.turnNo);
  if (menuFor !== turnKey) {
    menu = { kind: 'root' };
    menuFor = turnKey;
  }
  const targeting = menu.kind === 'target' ? menu.side : null;

  const enemies = h('div', { class: 'side enemies' }, enemyOrder(b.enemies).map((e) => card(app, b, e, targeting === 'enemy' && alive(e))));
  const partyEl = h('div', { class: 'side party' }, b.party.map((c) => card(app, b, c, targeting === 'party' && alive(c))));
  const logLines = h('div', { class: 'combat-log-lines' }, b.log.slice(-12).map((l, i, arr) => h('div', { class: i === arr.length - 1 ? 'last' : '' }, l)));
  const log = h('div', { class: 'combat-log' }, logLines);

  let controls: HTMLElement;
  if (b.phase === 'over') {
    controls = resultPanel(app, b);
  } else if (b.phase === 'input' && actor?.char) {
    controls = actionPanel(app, b, actor);
  } else {
    controls = waitingPanel(b, actor);
  }

  el.replaceChildren(
    h('div', { class: 'combat-head' }, h('span', null, b.zone ? `☠️ Hostile Zone · Wave ${b.zone.wave + 1}/${b.zone.waves}` : '⚔️ Encounter'), h('span', null, `Round ${b.round}`),
      app.s.settings.debug && b.phase !== 'over' ? h('button', { class: 'btn small', onclick: () => app.simStep(b.zone ? 55 : 35, 0) }, `🐞 Walk ${b.zone ? 55 : 35} m`) : null),
    ...(b.phase === 'over' ? [] : [turnStrip(b)!]),
    enemies,
    log,
    partyEl,
    controls,
  );
  pinLogToBottom(log, logLines);
  // Keep an open status legend across re-renders, with fresh turn counts; close it when nothing is left to show.
  lastBattle = b;
  if (legendFor) {
    const c = legendFor.battle === b && b.phase !== 'over' ? [...b.party, ...b.enemies].find((x) => x.key === legendFor!.key) : undefined;
    if (c && Object.keys(c.statuses).length) openStatusLegend(c, legendFor.picked, b);
    else closeStatusLegend();
  }
}

function actionPanel(app: App, b: Battle, actor: Combatant): HTMLElement {
  const ch = actor.char!;
  const s = app.s;
  const head = h('div', { class: 'controls-head' }, `${actor.name}: what now?`);
  const back = h('button', { class: 'btn ghost', onclick: () => setMenu(app, { kind: 'root' }) }, '← Back');

  if (menu.kind === 'target') {
    return h('div', { class: 'controls' }, h('div', { class: 'controls-head' }, menu.title), h('div', { class: 'hint' }, `Tap ${menu.side === 'enemy' ? 'an enemy' : 'an ally'} above.`), back);
  }

  if (menu.kind === 'abilities') {
    const list = unlockedAbilities(ch).map((id) => {
      const def = ABILITIES[id];
      const real = abilityCost(ch, id);
      const cost = [
        real.caffeine ? `☕${real.caffeine}` : '',
        real.patience ? `🧘${real.patience}` : '',
        def.cost.dignityPct ? `🎩${def.cost.dignityPct}%` : real.dignity ? `🎩${real.dignity}` : '',
      ].filter(Boolean).join(' ');
      const usedOnce = (id === 'secondCall' || id === 'adjourned') && (actor.uses?.[id] ?? 0) > 0;
      const noKo = id === 'secondCall' && !usedOnce && !b.party.some((p) => !alive(p));
      const note = usedOnce ? 'Used this fight' : noKo ? 'Nobody to pick up' : '';
      const ok = !usedOnce && !noKo && canAfford(ch, id);
      const onclick = () => {
        if (def.target === 'enemy') setMenu(app, { kind: 'target', side: 'enemy', title: def.name, make: (t) => ({ type: 'ability', id, target: t }) });
        else if (def.target === 'ally') setMenu(app, { kind: 'target', side: 'party', title: def.name, make: (t) => ({ type: 'ability', id, target: t }) });
        else app.combatAction({ type: 'ability', id });
      };
      return h('button', { class: 'btn list', disabled: !ok, onclick }, h('b', null, def.name), h('span', { class: 'cost' }, cost), h('small', null, def.desc), note ? h('small', { class: 'muted' }, note) : null);
    });
    return h('div', { class: 'controls' }, head, h('div', { class: 'list-wrap' }, list), back);
  }

  if (menu.kind === 'items') {
    const owned = Object.entries(s.inventory).filter(([id, n]) => n > 0 && ITEMS[id]?.kind === 'consumable');
    const list = owned.length
      ? owned.map(([id, n]) => {
          const def = ITEMS[id];
          return h(
            'button',
            { class: 'btn list', onclick: () => setMenu(app, { kind: 'target', side: 'party', title: def.name, make: (t) => ({ type: 'item', id, target: t }) }) },
            h('b', null, `${def.icon} ${def.name} ×${n}`),
            h('small', null, def.desc),
          );
        })
      : [h('div', { class: 'hint' }, 'Your pockets are empty.')];
    return h('div', { class: 'controls' }, head, h('div', { class: 'list-wrap' }, list), back);
  }

  const fleeOk = canFlee(b);
  return h(
    'div',
    { class: 'controls' },
    head,
    h(
      'div',
      { class: 'action-grid' },
      h('button', { class: 'btn big', onclick: () => setMenu(app, { kind: 'target', side: 'enemy', title: 'Attack', make: (t) => ({ type: 'attack', target: t }) }) }, '👊 Attack'),
      h('button', { class: 'btn big', onclick: () => setMenu(app, { kind: 'abilities' }) }, '✨ Ability'),
      h('button', { class: 'btn big', onclick: () => setMenu(app, { kind: 'items' }) }, '🎒 Item'),
      h(
        'button',
        { class: 'btn big', disabled: !fleeOk, onclick: () => app.combatAction({ type: 'flee' }) },
        '📞 Fake a Call',
        h('small', null, fleeOk ? `${Math.round(fleeChance(ch) * 100)}%` : 'not vs boss'),
      ),
    ),
  );
}

/**
 * Between the party's turns the action buttons stay where they are, greyed out,
 * so the layout (and the log above) doesn't jump around on every enemy turn.
 */
function waitingPanel(b: Battle, actor: Combatant | undefined): HTMLElement {
  const label = !actor ? '…' : actor.side === 'enemy' ? `Enemy turn: ${actor.name}…` : `${actor.name}'s turn…`;
  const off = (text: string, small?: string) => h('button', { class: 'btn big', disabled: true }, text, small ? h('small', null, small) : null);
  return h(
    'div',
    { class: 'controls waiting' },
    h('div', { class: 'controls-head' }, label),
    h('div', { class: 'action-grid' }, off('👊 Attack'), off('✨ Ability'), off('🎒 Item'), off('📞 Fake a Call', canFlee(b) ? '\u00a0' : 'not vs boss')),
  );
}

function resultPanel(app: App, b: Battle): HTMLElement {
  const title = b.outcome === 'win' ? '🏆 Victory!' : b.outcome === 'fled' ? '🏃 You got away.' : '😖 Humiliated…';
  const lines: (string | HTMLElement)[] = [];
  if (b.outcome === 'win' && b.rewards) {
    const r = b.rewards;
    lines.push(`+${r.xp} XP each · +${r.coins} coins`);
    if (r.items.length) lines.push(`Loot: ${r.items.join(', ')}`);
    for (const m of r.messages) lines.push(h('b', null, `⭐ ${m}`));
  }
  if (b.outcome === 'lose') lines.push('You need time to recover your Dignity before facing the city again.');
  for (const l of b.extra ?? []) lines.push(h('b', null, l));
  const moreWaves = b.outcome === 'win' && b.zone && b.zone.wave + 1 < b.zone.waves;
  const buttons = moreWaves
    ? h(
        'div',
        { class: 'btn-row' },
        h('button', { class: 'btn primary', onclick: () => app.endBattle(true) }, `➡️ Wave ${b.zone!.wave + 2}${b.zone!.wave + 2 === b.zone!.waves ? ' (boss)' : ''}`),
        h('button', { class: 'btn', onclick: () => app.endBattle(false) }, '🏃 Leave with loot'),
      )
    : h('button', { class: 'btn primary', onclick: () => app.endBattle() }, 'Continue');
  return h('div', { class: 'controls result' }, h('div', { class: 'controls-head' }, title), lines.map((l) => h('div', null, l)), buttons);
}
