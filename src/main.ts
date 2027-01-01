import './style.css';
import { App } from './app';
import { initLang, setLang, translateStatic } from './i18n';
import { langRow } from './ui/lang';
import { CLASS_IDS } from './data/classes';
import { registerServiceWorker } from './offline';
import { init as initSaves, keepUnreadable, loadCurrent, startNew } from './saves';
import { newGame } from './state';
import * as storage from './storage';
import type { ClassId, GameState } from './types';
import { classDetail, classTile } from './ui/classCard';
import { $, h, toast } from './ui/dom';
import { startPixelIcons } from './ui/pixelIcons';
import { renderRecoveryBlock } from './ui/recovery';
import { announceUpdate, notifyAppReadyOnce, scheduleChecks, startUpdater, update } from './update';

function startUpdateChecks(): void {
  window.setTimeout(() => void announceUpdate(), 1500);
  scheduleChecks();
}

function enterGame(s: GameState, opts?: { battleDropped?: boolean; droppedSpawnId?: string | null }): void {
  const app = new App(s);
  (window as any).app = app; // handy for debugging from the console
  app.start(opts);
  notifyAppReadyOnce();
  startUpdateChecks();
}

async function boot(): Promise<void> {
  // DES-1: create urbanrpg.install once on first boot, also in the browser.
  storage.installId();

  // DES-34 state 1: `aggiornamento`
  const reloading = await startUpdater();
  if (reloading) return;

  // DES-34 state 2: `versione`
  const build = await update.localBuild();
  initSaves(build);

  // DES-34 state 3: `lettura`
  const loaded = loadCurrent();
  const s = loaded.outcome === 'ok' ? loaded.state : null;
  initLang(
    !!s,
    () => storage.get('urbanrpg.lang'),
    (l) => storage.set('urbanrpg.lang', l),
  );
  translateStatic();
  startPixelIcons();

  if (loaded.outcome === 'ok') {
    try {
      enterGame(loaded.state, {
        battleDropped: loaded.battleDropped,
        droppedSpawnId: loaded.droppedSpawnId,
      });
    } catch (e) {
      // DES-34 failure mode: keep saved text intact, make unreadable copy, show recovery, DO NOT confirm startup.
      console.error('Boot into game failed', e);
      (window as any).app = undefined;
      keepUnreadable();
      $('#game').classList.add('hidden');
      showRecoveryBoot('unreadable', false);
    }
  } else if (loaded.outcome === 'unreadable' || loaded.outcome === 'newer') {
    showRecoveryBoot(loaded.outcome, true);
  } else {
    showCreate();
  }
}

function showRecoveryBoot(mode: 'unreadable' | 'newer', confirmReady = true): void {
  const root = $('#create');
  root.replaceChildren(
    h(
      'div',
      { class: 'create-inner' },
      h('h1', { class: 'title' }, h('img', { class: 'logo', src: './logo.png', alt: '' }), 'Urban Quest'),
      langRow((l) => {
        setLang(l);
        showRecoveryBoot(mode, confirmReady);
      }),
      renderRecoveryBlock({ mode, onCreateNew: () => showCreate() }),
    ),
  );
  root.classList.remove('hidden');
  if (confirmReady) {
    notifyAppReadyOnce();
    startUpdateChecks();
  }
}

function showCreate(): void {
  const root = $('#create');
  let chosen: ClassId = 'barbarian';
  const nameInput = h('input', { class: 'name-input', maxlength: 20, placeholder: 'Your name', value: '' });
  const tiles = h('div', { class: 'class-tiles' });
  const detail = h('div', null);
  const render = () => {
    tiles.replaceChildren(...CLASS_IDS.map((id) => classTile(id, chosen === id, () => { chosen = id; render(); })));
    detail.replaceChildren(classDetail(chosen));
  };
  render();
  root.replaceChildren(
    h(
      'div',
      { class: 'create-inner' },
      h('h1', { class: 'title' }, h('img', { class: 'logo', src: './logo.png', alt: '' }), 'Urban Quest'),
      langRow((l) => {
        const typed = (nameInput as HTMLInputElement).value;
        setLang(l);
        showCreate();
        ($('.name-input') as HTMLInputElement).value = typed;
      }),
      h('p', { class: 'tagline' }, 'Your neighbourhood is a dungeon. Your Dignity is your health bar.'),
      nameInput,
      h('h3', { class: 'pick-head' }, 'Choose your class'),
      tiles,
      detail,
      h(
        'button',
        {
          class: 'btn primary big',
          onclick: () => {
            const name = (nameInput as HTMLInputElement).value.trim();
            if (!name) return toast('Every hero needs a name.');
            const s = newGame(name, chosen);
            if (!startNew(s)) return toast('Could not save your game. Free some space and try again.');
            root.classList.add('hidden');
            enterGame(s);
          },
        },
        'Start the adventure',
      ),
      h(
        'details',
        { class: 'import' },
        h('summary', null, 'Import a save'),
        renderRecoveryBlock({ mode: 'create' }),
      ),
    ),
  );
  root.classList.remove('hidden');
  notifyAppReadyOnce();
  startUpdateChecks();
}

if (!(window as any).oldWebView) {
  registerServiceWorker();
  update.notify = (m) => toast(m, 5000);
  void boot();
}
