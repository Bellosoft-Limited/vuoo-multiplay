// Quick reactions: a bar of fixed buttons to send one, and a feed that shows the ones other players sent for a few
// seconds. No free text, so nothing to moderate (GDD decision 53).
import {
  REACTION_SHOWN_MS,
  REACTIONS,
  type GamePublicState,
  type Reaction,
} from '../../contracts.js';
import { el } from '../dom.js';
import type { Translate } from '../types.js';
import { button } from './button.js';

export const REACTION_ICONS: Record<Reaction, string> = {
  like: '👍',
  wow: '😮',
  laugh: '😂',
  fire: '🔥',
  oops: '😅',
  nice: '👏',
};

export const REACTIONS_CSS = `
.vm-reaction-bar { display: flex; flex-wrap: nowrap; justify-content: center; gap: .25rem; margin: .5rem 0;
  padding: .375rem; border-radius: 999px; background: var(--vm-raised); box-shadow: 0 0 0 2px var(--vm-border); }
.vm-reaction-bar .vm-btn { padding: 0; width: 3rem; height: 3rem; min-height: 3rem; border-radius: 50%;
  border-color: transparent; background: transparent; font-size: 1.75rem; line-height: 1;
  transition: transform .12s ease-out, background-color .12s; }
.vm-reaction-bar .vm-btn:hover { background: var(--vm-highlight-soft); transform: scale(1.18); }
.vm-reaction-bar .vm-btn:active { transform: scale(.92); }
.vm-reaction-feed { position: fixed; top: .75rem; left: 50%; transform: translateX(-50%); z-index: 20;
  display: flex; flex-direction: column; align-items: center; gap: .5rem; pointer-events: none; }
.vm-reaction-chip { display: flex; align-items: center; gap: .625rem; margin: 0; background: var(--vm-raised);
  border: 2px solid var(--vm-border); border-left-width: .5rem; border-radius: 1.25rem; padding: .25rem 1.125rem .25rem .75rem;
  font-weight: 700; box-shadow: 0 .5rem 1.25rem var(--vm-shadow);
  animation: vm-reaction-pop .32s cubic-bezier(.2, 1.4, .4, 1), vm-reaction-out .4s ease-in 2.6s forwards; }
.vm-reaction-chip-X { border-left-color: var(--vm-stripe-x); }
.vm-reaction-chip-O { border-left-color: var(--vm-stripe-o); }
.vm-reaction-emoji { font-size: 2.5rem; line-height: 1.1; }
@keyframes vm-reaction-pop { from { opacity: 0; transform: translateY(-.75rem) scale(.5); } }
@keyframes vm-reaction-out { to { opacity: 0; transform: translateY(-.5rem); } }
@media (prefers-reduced-motion: reduce) { .vm-reaction-chip { animation: none; } }
@media (max-width: 26rem) { .vm-reaction-bar .vm-btn { width: 2.625rem; height: 2.625rem; min-height: 2.625rem; font-size: 1.5rem; } }
`;

/** The buttons that send a reaction; the label of each one is its meaning, for screen readers. */
export function createReactionBar(
  doc: Document,
  options: { t: Translate; onSend: (reaction: Reaction) => void },
): HTMLElement {
  const bar = el(doc, 'div', 'vm-reaction-bar');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', options.t('tictaccrazy.reaction.label'));
  bar.append(
    ...REACTIONS.map((reaction) => {
      const node = button(doc, {
        label: REACTION_ICONS[reaction],
        onClick: () => {
          options.onSend(reaction);
        },
      });
      node.setAttribute('aria-label', options.t(`tictaccrazy.reaction.${reaction}`));
      node.dataset.reaction = reaction;
      return node;
    }),
  );
  return bar;
}

export interface ReactionFeed {
  node: HTMLElement;
  /** Shows the reactions that arrived since the last state; the first state only sets the starting point. */
  update(state: GamePublicState | null, t: Translate): void;
  dispose(): void;
}

/** Chips with a large icon and the name, tinted by the sender's team, that stay for `REACTION_SHOWN_MS`, shared by every screen of the game. */
export function createReactionFeed(
  doc: Document,
  /** The CSS prefix of the feed: the player screen uses `vm`, the big screen its own. */
  prefix = 'vm',
): ReactionFeed {
  const node = el(doc, 'div', `${prefix}-reaction-feed`);
  node.setAttribute('aria-live', 'polite');
  const seen = new Map<number, number>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let started = false;
  return {
    node,
    update(state, t) {
      if (!state) return;
      for (const { seat, reaction, n } of state.reactions) {
        if (seen.get(seat) === n) continue;
        seen.set(seat, n);
        if (!started) continue;
        const sender = state.players[seat];
        const chip = el(doc, 'p', `${prefix}-reaction-chip`);
        if (sender?.side) chip.classList.add(`${prefix}-reaction-chip-${sender.side}`);
        chip.append(
          el(doc, 'span', `${prefix}-reaction-emoji`, REACTION_ICONS[reaction]),
          ' ',
          el(doc, 'span', `${prefix}-reaction-name`, sender?.nickname ?? ''),
        );
        chip.setAttribute(
          'aria-label',
          `${state.players[seat]?.nickname ?? ''}: ${t(`tictaccrazy.reaction.${reaction}`)}`,
        );
        node.append(chip);
        const timer = setTimeout(() => {
          chip.remove();
          timers.delete(timer);
        }, REACTION_SHOWN_MS);
        timers.add(timer);
      }
      started = true;
    },
    dispose() {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      node.remove();
    },
  };
}
