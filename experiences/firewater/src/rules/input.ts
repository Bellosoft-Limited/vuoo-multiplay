// The button bitmask of `firewater.input.set` (GDD §4) and press latching. A phone sends its full button state on every
// change; the server may receive several masks between two simulation steps, or a jump pressed and released before the
// next step runs. The latch keeps the rising edges of Jump and Action until the next step consumes them, so a tap
// shorter than a step is never lost. Pure: no timers, DOM or I/O.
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

/** Horizontal intent: -1 left, 0 none, 1 right. Opposite buttons cancel out. */
export function horizontalIntent(mask: number): -1 | 0 | 1 {
  const { left, right } = decodeButtons(mask);
  if (left === right) return 0;
  return left ? -1 : 1;
}

/** What one simulation step reads from a player's buttons. */
export interface StepInput {
  /** Held direction: -1 left, 0 none, 1 right. */
  intent: -1 | 0 | 1;
  /** Jump went down since the previous step (a press, not a hold). */
  jump: boolean;
  /** Action went down since the previous step (a press, not a hold). */
  action: boolean;
}

/** No buttons: what a dead or absent character reads. */
export function noInput(): StepInput {
  return { intent: 0, jump: false, action: false };
}

/** A player's buttons between two steps: the mask held now and the presses no step has consumed yet. */
export interface InputLatch {
  held: number;
  jumpPressed: boolean;
  actionPressed: boolean;
}

export function createLatch(): InputLatch {
  return { held: 0, jumpPressed: false, actionPressed: false };
}

/** Records the mask a phone holds now. A Jump or Action bit that goes down stays latched until `consumeLatch`. */
export function latchButtons(latch: InputLatch, mask: number): void {
  const rising = mask & ~latch.held;
  if ((rising & BUTTONS.jump) !== 0) latch.jumpPressed = true;
  if ((rising & BUTTONS.action) !== 0) latch.actionPressed = true;
  latch.held = mask;
}

/** Reads the latch for one step and clears the presses it consumed; the held mask stays. */
export function consumeLatch(latch: InputLatch): StepInput {
  const input: StepInput = {
    intent: horizontalIntent(latch.held),
    jump: latch.jumpPressed,
    action: latch.actionPressed,
  };
  latch.jumpPressed = false;
  latch.actionPressed = false;
  return input;
}

/** Nothing held and nothing latched: a disconnect, or a level set up from its start. */
export function resetLatch(latch: InputLatch): void {
  latch.held = 0;
  latch.jumpPressed = false;
  latch.actionPressed = false;
}
