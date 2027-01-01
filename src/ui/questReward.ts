import type { App } from '../app';
import { clearRewardCards } from '../quests';
import { closeSheet, h, openSheet } from './dom';

/**
 * Popup for completed quests: what was done and what it paid (user, 20/12).
 * It stays until the player closes it; several quests handed in together share one popup.
 */
export function hasRewardCard(app: App): boolean {
  return !!app.s.rewardCards?.length;
}

export function openRewardCard(app: App, onDone?: () => void): void {
  const cards = app.s.rewardCards ?? [];
  if (!cards.length) return;
  const finish = () => {
    clearRewardCards(app.s);
    app.changed();
    onDone?.();
  };
  const body = h('div', { class: 'place reward' },
    ...cards.map((c) =>
      h('div', { class: 'quest-card reward-card' },
        h('b', null, `${c.icon} ${c.title}`),
        c.headline.startsWith('Quest complete') ? null : h('p', null, c.headline),
        h('div', { class: 'reward-row' },
          h('span', { class: 'reward-pill' }, `🪙 +${c.coins}`),
          h('span', { class: 'reward-pill' }, `⭐ +${c.xp} XP`),
        ),
        c.guild ? h('p', { class: 'muted' }, `Guild bonus: ${c.guild}.`) : null,
        c.bonus ? h('p', { class: 'reward-bonus' }, `🎁 ${c.bonus}`) : null,
        ...c.levelUps.map((l) => h('p', { class: 'reward-level' }, `🌟 ${l}`)),
      ),
    ),
    h('button', { class: 'btn primary', onclick: () => { closeSheet(); finish(); } }, 'Collect'),
  );
  if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(80);
  openSheet(cards.length > 1 ? `✅ ${cards.length} quests complete!` : '✅ Quest complete!', body, finish, { modal: true });
}
