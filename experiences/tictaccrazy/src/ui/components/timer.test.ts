// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';

import { URGENT_SECONDS, createTimer } from './timer.js';

describe('timer', () => {
  const make = () => createTimer(document, (seconds) => `${String(seconds)} s`);

  it('is a timer for assistive technology and paints the formatted seconds', () => {
    const timer = make();
    timer.paint(12);
    expect(timer.node.getAttribute('role')).toBe('timer');
    expect(timer.node.textContent).toBe('12 s');
  });

  it('is urgent at the threshold and below, and calm above it', () => {
    const timer = make();
    timer.paint(URGENT_SECONDS + 1);
    expect(timer.node.classList.contains('vm-timer-urgent')).toBe(false);
    timer.paint(URGENT_SECONDS);
    expect(timer.node.classList.contains('vm-timer-urgent')).toBe(true);
    timer.paint(20);
    expect(timer.node.classList.contains('vm-timer-urgent')).toBe(false);
  });
});
