// Pure helpers for the Controller button bitmask (no timers, DOM or I/O).
import { BUTTONS } from '../contracts.js';

export interface ButtonState {
  left: boolean;
  right: boolean;
  jump: boolean;
  action: boolean;
}

export function decodeButtons(mask: number): ButtonState {
  return {
    left: (mask & BUTTONS.left) !== 0,
    right: (mask & BUTTONS.right) !== 0,
    jump: (mask & BUTTONS.jump) !== 0,
    action: (mask & BUTTONS.action) !== 0,
  };
}

/** Horizontal intent: -1, 0 or 1. Opposite buttons cancel out. */
export function horizontalIntent(mask: number): -1 | 0 | 1 {
  const { left, right } = decodeButtons(mask);
  if (left === right) return 0;
  return left ? -1 : 1;
}
