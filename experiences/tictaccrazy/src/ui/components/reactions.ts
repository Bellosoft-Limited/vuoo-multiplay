// Quick reactions: a bar of fixed buttons to send one, and a feed that shows the ones other players sent for a few
// seconds. No free text, so nothing to moderate (GDD decision 53).
import {
  REACTION_COOLDOWN_MS,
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
/* The bar sticks to the foot of the screen: big buttons with the meaning under each emoji. */
.vm-reaction-bar { position: sticky; bottom: .5rem; margin-top: auto; z-index: 5; display: flex; flex-wrap: nowrap; justify-content: center;
  gap: .25rem; margin: auto 0 0; padding: .375rem; border-radius: 1.5rem; background: var(--vm-surface);
  box-shadow: 0 0 0 2px var(--vm-border), 0 .5rem 1.5rem var(--vm-shadow); }
.vm-reaction-bar .vm-btn { position: relative; display: grid; justify-items: center; align-content: center; gap: .125rem;
  padding: 0; width: 4.5rem; height: 4.25rem; min-height: 0; border-radius: 1rem; border-color: transparent;
  background: transparent; box-shadow: none; font-size: 2.25rem; line-height: 1;
  transition: transform .12s ease-out, background-color .12s; }
.vm-reaction-bar .vm-btn::after { content: attr(data-label); font-size: .7rem; font-weight: 700; color: var(--vm-text-muted); }
.vm-reaction-bar .vm-btn:hover { background: var(--vm-highlight-soft); transform: translateY(-2px) scale(1.08); box-shadow: none; }
.vm-reaction-bar .vm-btn:active { transform: scale(.92); box-shadow: none; }
/* Cooldown: a ring drains around the button that was used, and taps meanwhile say so instead of doing nothing. */
.vm-reaction-bar .vm-btn.vm-cooling { opacity: .7; }
.vm-reaction-bar .vm-btn.vm-cooling::before { content: ''; position: absolute; inset: 0; border-radius: inherit; padding: 3px;
  background: conic-gradient(var(--vm-highlight) var(--vm-cool, 100%), transparent 0);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0); animation: vm-cool var(--vm-cool-ms, 2s) linear var(--vm-cool-delay, 0s) forwards; }
@property --vm-cool { syntax: '<percentage>'; inherits: false; initial-value: 100%; }
@keyframes vm-cool { from { --vm-cool: 100%; } to { --vm-cool: 0%; } }
@keyframes vm-nudge { 25% { transform: translateX(-3px); } 75% { transform: translateX(3px); } }
.vm-reaction-bar .vm-btn.vm-nudge { animation: vm-nudge .2s ease-in-out; }
.vm-reaction-feed { position: fixed; inset: 0; z-index: 20; pointer-events: none; }
.vm-reaction-stack { position: absolute; top: 10rem; display: flex; flex-direction: column; gap: .75rem; max-width: 22rem; }
.vm-reaction-stack-X { left: 15rem; align-items: flex-start; }
.vm-reaction-stack-O { right: 15rem; align-items: flex-end; }
.vm-reaction-stack-none { left: 50%; transform: translateX(-50%); align-items: center; }
.vm-reaction-chip { display: flex; align-items: center; gap: .875rem; margin: 0; padding: .5rem 1.5rem .5rem 1rem;
  border-radius: 1.5rem; background: var(--vm-surface); color: var(--vm-text); box-shadow: 0 .3rem 0 var(--vm-edge), 0 .75rem 1.5rem var(--vm-shadow);
  font-weight: 800; border: 2px solid var(--vm-border);
  animation: vm-reaction-pop .32s cubic-bezier(.2, 1.4, .4, 1), vm-reaction-out .4s ease-in 2.6s forwards; }
.vm-reaction-chip-X { background: var(--vm-banner-x); border-color: var(--vm-banner-x); color: var(--vm-on-banner);
  box-shadow: 0 .3rem 0 var(--vm-banner-x-edge), 0 .75rem 1.5rem var(--vm-shadow); }
.vm-reaction-chip-O { background: var(--vm-banner-o); border-color: var(--vm-banner-o); color: var(--vm-on-banner);
  box-shadow: 0 .3rem 0 var(--vm-banner-o-edge), 0 .75rem 1.5rem var(--vm-shadow); }
.vm-reaction-emoji { font-size: 5rem; line-height: 1; }
.vm-reaction-name { display: grid; font-size: .85rem; letter-spacing: .12em; text-transform: uppercase; }
.vm-reaction-name::after { content: attr(data-text); font-size: 1.75rem; letter-spacing: 0; text-transform: none; }
@keyframes vm-reaction-pop { from { opacity: 0; transform: translateY(-.75rem) scale(.5); } }
@keyframes vm-reaction-out { to { opacity: 0; transform: translateY(-.5rem); } }
@media (prefers-reduced-motion: reduce) { .vm-reaction-chip, .vm-reaction-bar .vm-btn.vm-nudge, .vm-reaction-bar .vm-btn.vm-cooling::before { animation: none; } }
/* On a phone the reaction is an alert across the top, in the colour of the sender's team. */
@media (max-width: 61.99rem) {
  .vm-reaction-stack, .vm-reaction-stack-X, .vm-reaction-stack-O { top: .75rem; left: .75rem; right: .75rem; max-width: none; align-items: stretch; transform: none; }
  .vm-reaction-chip { width: 100%; }
  .vm-reaction-emoji { font-size: 3.5rem; }
  .vm-reaction-bar { position: sticky; bottom: 0; width: 100%; border-radius: 1.25rem 1.25rem 0 0; margin: auto 0 0; justify-content: space-between; }
  .vm-reaction-bar { gap: .375rem; padding: .5rem; }
  .vm-reaction-bar .vm-btn { width: auto; flex: 1 1 0; height: 3.5rem; font-size: 1.75rem; background: var(--vm-cell); }
  .vm-reaction-bar .vm-btn::after { display: none; }
}
`;

export interface ReactionBar {
  node: HTMLElement;
  /** Puts the cooldown ring back where it should be: call it after the bar was moved in the page, which restarts CSS animations. */
  refresh(): void;
  dispose(): void;
}

/** The buttons that send a reaction; the label of each one is its meaning, for screen readers. */
export function createReactionBar(
  doc: Document,
  options: { t: Translate; onSend: (reaction: Reaction) => void },
): ReactionBar {
  const bar = el(doc, 'div', 'vm-reaction-bar');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', options.t('tictaccrazy.reaction.label'));
  /** The server lets one reaction through every `REACTION_COOLDOWN_MS` per player: the bar mirrors it. */
  let coolingUntil = 0;
  let cooling: HTMLElement | null = null;
  let coolTimer: ReturnType<typeof setTimeout> | undefined;
  const stopCooling = () => {
    cooling?.classList.remove('vm-cooling');
    cooling = null;
  };
  // The ring starts `elapsed` into its animation, so moving the bar in the page (which restarts it) cannot refill it.
  const paintRing = () => {
    const left = coolingUntil - Date.now();
    if (!cooling || left <= 0) {
      stopCooling();
      return;
    }
    cooling.style.setProperty('--vm-cool-ms', `${REACTION_COOLDOWN_MS}ms`);
    cooling.style.setProperty('--vm-cool-delay', `${left - REACTION_COOLDOWN_MS}ms`);
    cooling.classList.add('vm-cooling');
  };
  bar.append(
    ...REACTIONS.map((reaction) => {
      const node = button(doc, {
        label: REACTION_ICONS[reaction],
        onClick: () => {
          const now = Date.now();
          if (now < coolingUntil) {
            // Still cooling down: nudge the button instead of ignoring the tap in silence.
            node.classList.remove('vm-nudge');
            requestAnimationFrame(() => {
              node.classList.add('vm-nudge');
            });
            return;
          }
          coolingUntil = now + REACTION_COOLDOWN_MS;
          options.onSend(reaction);
          stopCooling();
          cooling = node;
          paintRing();
          clearTimeout(coolTimer);
          coolTimer = setTimeout(stopCooling, REACTION_COOLDOWN_MS);
        },
      });
      const meaning = options.t(`tictaccrazy.reaction.${reaction}`);
      node.setAttribute('aria-label', meaning);
      node.dataset.label = meaning;
      node.dataset.reaction = reaction;
      return node;
    }),
  );
  return {
    node: bar,
    refresh: paintRing,
    dispose() {
      clearTimeout(coolTimer);
    },
  };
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
  // The player screen keeps one stack per side, so a reaction of each team shows on its own side and never overlaps.
  const stacks = new Map<string, HTMLElement>();
  const stackFor = (side: string): HTMLElement => {
    let stack = stacks.get(side);
    if (!stack) {
      stack = el(doc, 'div', `vm-reaction-stack vm-reaction-stack-${side}`);
      stacks.set(side, stack);
      node.append(stack);
    }
    return stack;
  };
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
        const label = t(`tictaccrazy.reaction.${reaction}`);
        if (prefix === 'vm') {
          chip
            .querySelector<HTMLElement>(`.${prefix}-reaction-name`)
            ?.setAttribute('data-text', label);
          stackFor(sender?.side ?? 'none').append(chip);
        } else node.append(chip);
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
