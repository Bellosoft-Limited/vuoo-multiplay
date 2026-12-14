// The turn countdown: a pill that turns urgent (red, heavier) when few seconds are left. It only paints; the
// caller says how many seconds remain.
import { el } from '../dom.js';

export const URGENT_SECONDS = 6;

/**
 * When the countdown of a move turns urgent. Normal turns use `URGENT_SECONDS`; fast turns turn red in the last 3 s,
 * and never when the whole move lasts 3 s or less (it would be red from the start).
 */
export function urgentAt(turnSeconds: number | null, fastUrgent: number): number {
  if (turnSeconds === null) return URGENT_SECONDS;
  return turnSeconds <= fastUrgent ? -1 : fastUrgent;
}

export const TIMER_CSS = `
/* A ring with the seconds on a wide screen, a draining bar with the seconds under it on a phone. */
.vm-timer { --vm-frac: 1; position: relative; z-index: 0; display: grid; place-items: center; flex: none; margin: 0;
  width: 3.75rem; height: 3.75rem; border-radius: 50%; font-size: 1.1rem; font-weight: 800; white-space: nowrap; color: inherit;
  background: conic-gradient(currentColor calc(var(--vm-frac) * 360deg), rgb(255 255 255 / .25) 0);
  font-variant-numeric: tabular-nums; transition: color .2s; }
.vm-timer::before { content: ''; position: absolute; inset: .3125rem; z-index: -1; border-radius: 50%;
  background: var(--vm-banner-bg, var(--vm-raised)); }
.vm-timer-urgent { color: var(--vm-danger); }
.vm-banner .vm-timer-urgent { color: #fecaca; animation: vm-urgent .5s ease-in-out infinite alternate; }
@keyframes vm-urgent { to { transform: scale(1.08); } }
/* A countdown with words ("Next match in 6 s") is a pill, not a ring. */
@media (min-width: 62rem) {
  .vm-timer.vm-timer-text { width: auto; height: auto; padding: .375rem 1rem; border-radius: 999px; font-size: 1rem;
    background: rgb(0 0 0 / .15); }
  .vm-timer.vm-timer-text::before { display: none; }
}
@media (prefers-reduced-motion: reduce) { .vm-banner .vm-timer-urgent { animation: none; } }
@media (max-width: 61.99rem) {
  .vm-timer { width: 100%; height: auto; border-radius: 0; background: none; display: flex; flex-direction: column;
    align-items: flex-start; gap: .25rem; font-size: 1rem; }
  .vm-timer::before { position: static; z-index: auto; inset: auto; width: 100%; height: .625rem; border-radius: 999px;
    background: linear-gradient(90deg, currentColor calc(var(--vm-frac) * 100%), rgb(255 255 255 / .25) 0); }
}
`;

export interface Timer {
  node: HTMLElement;
  /** Paints the seconds left (already rounded up) and the urgency. */
  paint(seconds: number): void;
}

export function createTimer(
  doc: Document,
  format: (seconds: number) => string,
  /** Seconds at or below which the timer turns urgent; a countdown that is not a deadline passes -1. */
  urgentAt: number = URGENT_SECONDS,
  /** The seconds a full ring stands for, so the ring drains as the time runs out. */
  total = 0,
): Timer {
  const node = el(doc, 'p', 'vm-timer');
  node.setAttribute('role', 'timer');
  return {
    node,
    paint(seconds) {
      node.textContent = format(seconds);
      if (total > 0)
        node.style.setProperty('--vm-frac', String(Math.min(1, Math.max(0, seconds / total))));
      node.classList.toggle('vm-timer-urgent', seconds <= urgentAt);
    },
  };
}
