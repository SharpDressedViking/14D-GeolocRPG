import './style.css';
import { App } from './app';
import { maxStats } from './character';
import { CLASSES, CLASS_IDS, ABILITIES } from './data/classes';
import { deserialize, load, newGame, save } from './state';
import type { ClassId } from './types';
import { $, h, toast } from './ui/dom';

function boot(): void {
  const s = load();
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
  let chosen: ClassId = 'bard';
  const nameInput = h('input', { class: 'name-input', maxlength: 20, placeholder: 'Your name', value: '' });
  const cards = h('div', { class: 'class-cards' });
  const renderCards = () => {
    cards.replaceChildren(
      ...CLASS_IDS.map((id) => {
        const c = CLASSES[id];
        const m = maxStats({ id: '', name: '', classId: id, level: 1, xp: 0, cur: { dignity: 0, caffeine: 0, patience: 0 }, weapon: null, accessory: null });
        return h(
          'button',
          { class: `class-card${chosen === id ? ' selected' : ''}`, onclick: () => { chosen = id; renderCards(); } },
          h('div', { class: 'class-icon' }, c.icon),
          h('div', { class: 'class-name' }, c.name),
          h('div', { class: 'class-stats' }, `🎩 ${m.dignity}  ☕ ${m.caffeine}  🧘 ${m.patience}`),
          h('div', { class: 'class-style' }, c.style),
          h('div', { class: 'class-first' }, `Starts with: ${ABILITIES[c.abilities[0]].name}`),
        );
      }),
    );
  };
  renderCards();
  const importArea = h('textarea', { class: 'save-text', rows: 2, placeholder: 'Paste an exported save…' });
  root.replaceChildren(
    h(
      'div',
      { class: 'create-inner' },
      h('h1', null, '☕ Urban Quest'),
      h('p', { class: 'tagline' }, 'Your neighbourhood is a dungeon. Your Dignity is your health bar.'),
      nameInput,
      cards,
      h(
        'button',
        {
          class: 'btn primary big',
          onclick: () => {
            const name = (nameInput as HTMLInputElement).value.trim();
            if (!name) return toast('Every hero needs a name.');
            const s = newGame(name, chosen);
            save(s);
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
              try {
                save(deserialize((importArea as HTMLTextAreaElement).value.trim()));
                location.reload();
              } catch (e) {
                toast(`Import failed: ${(e as Error).message}`);
              }
            },
          },
          'Load',
        ),
      ),
    ),
  );
  root.classList.remove('hidden');
}

boot();
