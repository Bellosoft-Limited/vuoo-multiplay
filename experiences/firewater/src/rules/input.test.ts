import { describe, expect, it } from 'vitest';

import { BUTTONS } from '../contracts.js';
import {
  consumeLatch,
  createLatch,
  decodeButtons,
  horizontalIntent,
  latchButtons,
  resetLatch,
} from './input.js';

describe('button bitmask', () => {
  it('decodes each button from its bit', () => {
    expect(decodeButtons(0)).toEqual({ left: false, right: false, jump: false, action: false });
    expect(decodeButtons(BUTTONS.left | BUTTONS.jump)).toEqual({
      left: true,
      right: false,
      jump: true,
      action: false,
    });
    expect(decodeButtons(15)).toEqual({ left: true, right: true, jump: true, action: true });
  });

  it('turns left and right into an intent; both at once cancel out', () => {
    expect(horizontalIntent(0)).toBe(0);
    expect(horizontalIntent(BUTTONS.left)).toBe(-1);
    expect(horizontalIntent(BUTTONS.right | BUTTONS.action)).toBe(1);
    expect(horizontalIntent(BUTTONS.left | BUTTONS.right)).toBe(0);
  });
});

describe('press latching', () => {
  it('keeps a tap shorter than a step until the next step consumes it', () => {
    const latch = createLatch();
    latchButtons(latch, BUTTONS.jump);
    latchButtons(latch, 0);
    expect(consumeLatch(latch)).toEqual({ intent: 0, jump: true, action: false });
    expect(consumeLatch(latch)).toEqual({ intent: 0, jump: false, action: false });
  });

  it('reads a held button as one press, and a new press after a release', () => {
    const latch = createLatch();
    latchButtons(latch, BUTTONS.action | BUTTONS.right);
    expect(consumeLatch(latch)).toEqual({ intent: 1, jump: false, action: true });
    latchButtons(latch, BUTTONS.action | BUTTONS.right);
    expect(consumeLatch(latch)).toEqual({ intent: 1, jump: false, action: false });
    latchButtons(latch, BUTTONS.right);
    latchButtons(latch, BUTTONS.right | BUTTONS.action);
    expect(consumeLatch(latch).action).toBe(true);
  });

  it('keeps the held direction across steps, and drops everything on reset', () => {
    const latch = createLatch();
    latchButtons(latch, BUTTONS.left | BUTTONS.jump);
    resetLatch(latch);
    expect(consumeLatch(latch)).toEqual({ intent: 0, jump: false, action: false });
    latchButtons(latch, BUTTONS.left);
    expect(consumeLatch(latch).intent).toBe(-1);
    expect(consumeLatch(latch).intent).toBe(-1);
  });
});
