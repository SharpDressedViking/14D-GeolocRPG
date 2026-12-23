import './style.css';
import { App } from './app';
import { initLang, setLang, translateStatic } from './i18n';
import { langRow } from './ui/lang';
import { CLASS_IDS } from './data/classes';
import { registerServiceWorker } from './offline';
import { init as initSaves, loadCurrent, replaceCurrent, startNew } from './saves';
import { newGame } from './state';
import * as storage from './storage';
import type { ClassId } from './types';
import { classDetail, classTile } from './ui/classCard';
import { $, h, toast } from './ui/dom';
import { startPixelIcons } from './ui/pixelIcons';
import { announceUpdate, scheduleChecks, startUpdater, update } from './update';

function boot(): void {
  initSaves('dev');
  const loaded = loadCurrent();
  const s = loaded.outcome === 'ok' ? loaded.state : null;
  initLang(
    !!s,
    () => storage.get('urbanrpg.lang'),
    (l) => storage.set('urbanrpg.lang', l),
  );
  translateStatic();
  startPixelIcons();
  if (s) {
    const app = new App(s);
    (window as any).app = app; // handy for debugging from the console
    app.start();
  } else {
    showCreate();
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
  const importArea = h('textarea', { class: 'save-text', rows: 2, placeholder: 'Paste an exported save…' });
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
            const app = new App(s);
            (window as any).app = app;
            app.start();
          },
        },
        'Start the adventure',
      ),
      h(
        'details',
        { class: 'import' },
        h('summary', null, 'Import a save'),
        importArea,
        h(
          'button',
          {
            class: 'btn small',
            onclick: () => {
              const raw = (importArea as HTMLTextAreaElement).value.trim();
              if (!replaceCurrent(raw, 'import')) {
                return toast('Import failed: invalid save or not enough space.');
              }
              location.reload();
            },
          },
          'Load',
        ),
      ),
    ),
  );
  root.classList.remove('hidden');
}

registerServiceWorker();
update.notify = (m) => toast(m, 5000);
// Android app: switch to an update downloaded last time before showing the game.
startUpdater().then((reloading) => {
  if (reloading) return;
  boot();
  window.setTimeout(() => void announceUpdate(), 1500);
  scheduleChecks();
});
