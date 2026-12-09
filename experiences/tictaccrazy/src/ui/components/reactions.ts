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
.vm-reaction-bar { display: flex; flex-wrap: wrap; justify-content: center; gap: .375rem; margin: .5rem 0; }
.vm-reaction-bar .vm-btn { padding: .25rem .625rem; font-size: 1.25rem; min-height: 2.5rem; }
.vm-reaction-feed { position: fixed; top: .5rem; left: 50%; transform: translateX(-50%); z-index: 20;
  display: flex; flex-direction: column; align-items: center; gap: .25rem; pointer-events: none; }
.vm-reaction-chip { background: var(--vm-raised); border: 2px solid var(--vm-border); border-radius: 999px;
  padding: .25rem .875rem; font-weight: 600; box-shadow: 0 .25rem .75rem var(--vm-shadow);
  animation: vm-reaction-in .2s ease-out; }
@keyframes vm-reaction-in { from { opacity: 0; transform: translateY(-.5rem); } }
@media (prefers-reduced-motion: reduce) { .vm-reaction-chip { animation: none; } }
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

/** Chips with "name icon" that stay for `REACTION_SHOWN_MS`, shared by every screen of the game. */
export function createReactionFeed(doc: Document): ReactionFeed {
  const node = el(doc, 'div', 'vm-reaction-feed');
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
        const chip = el(
          doc,
          'p',
          'vm-reaction-chip',
          `${state.players[seat]?.nickname ?? ''} ${REACTION_ICONS[reaction]}`,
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
