import type { App } from '../app';
import { canReportPlace, chooseEnding, nextStoryCard, currentAct, currentStep, pauseLines, reportPlaceUnreachable, startStep, stepProgress, stepText, storyFightReady, storyStatus } from '../campaign';
import { ACTS, STEPS_PER_DAY, STORY_RANGE } from '../data/campaign';
import { ITEMS } from '../data/items';
import { UNIQUES } from '../data/uniques';
import { ABILITIES } from '../data/talents';
import { isHumiliated } from '../state';
import { findZone } from '../zones';
import { closeSheet, h, openSheet, toast } from './dom';
import { openZone } from './panels';

/** One short line for the HUD, or null when the story has nothing to say right now. */
export function storyHudText(app: App): string | null {
  const s = app.s;
  if (s.campaign.unread) return '📣 Story: new lines to read';
  const st = storyStatus(s);
  const step = currentStep(s);
  switch (st.kind) {
    case 'choice': return '📣 Story: decide what happens to the boss';
    case 'ready': return `📣 Story: ${step?.title ?? ''} is ready`;
    case 'active': return `📣 ${step!.title}: ${stepProgress(s)}`;
    default: return null;
  }
}

/** The Story panel: where the campaign stands and what to do next. */
export function openStory(app: App): void {
  const s = app.s;
  const c = s.campaign;
  const act = currentAct(s);
  const step = currentStep(s);
  const st = storyStatus(s);
  const body = h('div', { class: 'place story' });
  const reopen = () => {
    app.changed();
    openStory(app);
  };
  body.append(h('p', { class: 'muted' }, `Out of Order · main story. ${STEPS_PER_DAY} steps a day; the places are around your Base.`));
  if (c.unread) body.append(h('button', { class: 'btn primary', onclick: () => app.nextCard() }, '📣 Read the new lines'));

  switch (st.kind) {
    case 'choice':
      body.append(h('p', null, 'The boss is beaten. Their fate is in your hands.'), h('button', { class: 'btn primary', onclick: () => app.nextCard() }, 'Decide'));
      break;
    case 'end':
      body.append(h('p', null, 'To be continued: the next act is still being written.'));
      break;
    case 'tutorial':
      body.append(h('h3', null, act!.title), h('p', null, 'Opens when you finish the tutorial (🎓 button at the bottom).'));
      break;
    case 'level':
      body.append(h('h3', null, act!.title), h('p', null, `Opens at level ${st.level}. You are level ${s.player.level}.`));
      break;
    case 'tomorrow':
      body.append(h('h3', null, act!.title), ...pauseLines(s).map((l) => h('p', { class: 'story-line' }, l)), h('p', null, `Next: ${step!.title}, from tomorrow.`));
      break;
    case 'ready':
      body.append(h('h3', null, act!.title));
      if (c.step === 0) {
        body.append(...act!.intro.map((l) => h('p', { class: 'story-line' }, l)));
        body.append(...act!.introReplies.map((r, i) =>
          h('button', {
            class: 'btn story-reply',
            onclick: () => {
              startStep(s, app.storyCtx(), i);
              if (currentStep(s)?.place && !s.campaign.place) app.ensureStoryPois();
              app.changed();
              openSheet(`📣 ${act!.title}`, h('div', { class: 'place story' },
                h('p', { class: 'story-line' }, r.answer),
                h('h3', null, step!.title),
                h('p', null, stepText(s)),
                h('button', { class: 'btn primary', onclick: () => openStory(app) }, 'OK'),
              ));
            },
          }, `“${r.text}”`),
        ));
      } else {
        body.append(
          h('p', null, h('b', null, `Next: ${step!.title}`)),
          h('p', { class: 'muted' }, stepText(s)),
          h('button', { class: 'btn primary', onclick: () => {
            startStep(s, app.storyCtx());
            if (currentStep(s)?.place && !s.campaign.place) app.ensureStoryPois();
            reopen();
          } }, 'Start'),
        );
      }
      break;
    case 'active': {
      // Title and counter as separate texts, so the title gets translated (user, 22/12).
      body.append(h('h3', null, act!.title, ` · ${c.step + 1}/${act!.steps.length}`), h('p', null, h('b', null, step!.title)), h('p', null, stepText(s)));
      body.append(h('div', { class: 'quest-status' }, stepProgress(s, app.pos)));
      const place = c.place;
      if (step!.kind === 'fight' && place) {
        if (storyFightReady(s, app.pos)) {
          body.append(isHumiliated(s)
            ? h('p', null, 'You are in no state to pick a fight. Recover your Dignity first.')
            : h('button', { class: 'btn primary', onclick: () => app.startStoryFight() }, '⚔️ Confront them'));
        } else if (app.pos) {
          body.append(h('p', { class: 'muted' }, `Get within ${STORY_RANGE} m of the 📣 marker.`));
        }
      }
      if (step!.kind === 'zone' && c.zone) {
        const z = findZone(s, c.zone.id);
        if (z) body.append(h('button', { class: 'btn', onclick: () => openZone(app, z) }, '📣 Open the story zone'));
      }
      if (place && s.settings.debug) {
        body.append(h('button', { class: 'btn', onclick: () => {
          app.moveTo(place.lat, place.lon, { teleport: true });
          if (!s.campaign.unread) openStory(app); // arriving may have finished the step: its card is open then
        } }, '🐞 Teleport there'));
      }
      break;
    }
  }
  const done = Object.entries(c.choices).map(([i, ch]) => {
    const a = ACTS[Number(i)];
    return h('li', null, `${a.title}: ${ch === 'spare' ? `spared ${UNIQUES[a.spare.unique].name}` : `took ${ITEMS[a.item.id].name}`}`);
  });
  if (done.length) body.append(h('h3', null, 'Done'), h('ul', null, done));
  openSheet('📣 Story', body);
}

/**
 * "🚧 Not reachable" for the story place: only on the panel of the point itself (tap on the map), not in
 * the Story panel (user, 22/12). Picks another place, once a day. Null when it doesn't apply here.
 */
export function storyUnreachableButton(app: App, after: () => void): HTMLElement | null {
  const s = app.s;
  const c = s.campaign;
  if (!c.started || !c.place || !currentStep(s)?.place) return null;
  if (!canReportPlace(s)) return h('p', { class: 'muted' }, 'Not reachable? You can move this place once a day: try again tomorrow.');
  return h('button', { class: 'btn', onclick: () => {
    const sctx = app.storyCtx();
    if (reportPlaceUnreachable(s, sctx)) {
      toast(`📣 New place: ${s.campaign.place!.name}.`, 4000);
      app.storyPlaceMoved();
    } else if (!sctx.poisReady) {
      app.ensureStoryPois();
      toast('Looking for a place near your Base…', 4000);
    }
    after();
  } }, '🚧 Not reachable');
}

/** Panel of the story point on the map (tap on its 📣 marker when it can't be confronted yet). */
export function openStoryPoint(app: App): void {
  const s = app.s;
  const c = s.campaign;
  const step = currentStep(s);
  const place = c.place;
  if (!c.started || !step || !place) return openStory(app);
  const body = h('div', { class: 'place story' },
    h('p', { class: 'muted' }, `📣 ${step.title}`),
    h('p', null, stepText(s)),
    h('div', { class: 'quest-status' }, stepProgress(s, app.pos)),
  );
  if (step.kind === 'fight') body.append(h('p', { class: 'muted' }, `Get within ${STORY_RANGE} m of the 📣 marker.`));
  if (s.settings.debug) {
    body.append(h('button', { class: 'btn', onclick: () => {
      app.moveTo(place.lat, place.lon, { teleport: true });
      if (!s.campaign.unread) openStoryPoint(app);
    } }, '🐞 Teleport there'));
  }
  body.append(storyUnreachableButton(app, () => openStoryPoint(app)) ?? '', h('button', { class: 'btn ghost small', onclick: () => openStory(app) }, '📣 Story'));
  openSheet(`📣 ${place.name}`, body);
}

/** Story lines not read yet; for a beaten act boss, the choice (cannot be closed or skipped). */
export function openStoryCard(app: App, onDone?: () => void): void {
  const s = app.s;
  const c = s.campaign;
  const u = c.unread;
  const body = h('div', { class: 'place story' });
  if (u) body.append(...u.lines.map((l) => h('p', { class: 'story-line' }, l)));
  if (c.pendingChoice !== null) {
    const act = ACTS[c.pendingChoice];
    const uq = UNIQUES[act.spare.unique];
    const it = ITEMS[act.item.id];
    const pick = (ch: 'spare' | 'item') => {
      const msgs = chooseEnding(s, ch);
      for (const m of msgs.slice(1)) toast(m, 4000);
      app.flush(true);
      app.changed();
      closeSheet();
      onDone?.();
    };
    body.append(
      h('div', { class: 'quest-card' },
        h('b', null, act.spare.label),
        h('p', { class: 'muted' }, `${uq.icon} ${uq.name} joins you: a unique companion with a fixed progression. ${uq.style} Abilities: ${uq.abilities.map((a) => `${ABILITIES[a.id].name}${a.level > 1 ? ` (Lv ${a.level})` : ''}`).join(', ')}.`),
        h('p', { class: 'muted' }, `${it.name} is lost forever.`),
        h('button', { class: 'btn primary', onclick: () => pick('spare') }, 'Spare them'),
      ),
      h('div', { class: 'quest-card' },
        h('b', null, act.item.label),
        h('p', { class: 'muted' }, `${it.icon} ${it.name} (One of a Kind weapon): ${it.desc}`),
        h('p', { class: 'muted' }, `${uq.name} never joins you.`),
        h('button', { class: 'btn primary', onclick: () => pick('item') }, 'Take it'),
      ),
    );
    openSheet(`📣 ${u?.title ?? act.title}`, body, undefined, { modal: true, noClose: true });
    return;
  }
  // Closing removes the card from its source, tries auto-starting the next step if none remain,
  // and returns control to App.nextCard() (DES-43).
  const finish = () => {
    nextStoryCard(s);
    app.changed();
    if (!s.campaign.unread) app.storyAutoStart(false);
    onDone?.();
  };
  body.append(h('button', { class: 'btn primary', onclick: () => { closeSheet(); finish(); } }, 'OK'));
  if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(60);
  openSheet(`📣 ${u?.title ?? 'Story'}`, body, finish, { modal: true });
}
