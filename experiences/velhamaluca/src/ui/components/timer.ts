// The turn countdown: a pill that turns urgent (red, heavier) when few seconds are left. It only paints; the
// caller says how many seconds remain.
import { el } from '../dom.js';

export const URGENT_SECONDS = 6;

export const TIMER_CSS = `
.vm-timer { font-size: 1.75rem; font-weight: 500; margin: 0; padding: .25rem 1.25rem; border-radius: 999px;
  background: var(--vm-raised); box-shadow: 0 0 0 2px var(--vm-border); font-variant-numeric: tabular-nums;
  transition: color .2s, box-shadow .2s; }
.vm-timer-urgent { font-weight: 700; color: var(--vm-danger); background: var(--vm-danger-soft);
  box-shadow: 0 0 0 2px var(--vm-danger); }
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
): Timer {
  const node = el(doc, 'p', 'vm-timer');
  node.setAttribute('role', 'timer');
  return {
    node,
    paint(seconds) {
      node.textContent = format(seconds);
      node.classList.toggle('vm-timer-urgent', seconds <= urgentAt);
    },
  };
}
