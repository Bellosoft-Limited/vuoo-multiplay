import { describe, expect, it } from 'vitest';

import { BUTTONS } from '../contracts.js';
import { decodeButtons, horizontalIntent } from './input.js';

describe('button bitmask', () => {
  it('decodes every button independently', () => {
    expect(decodeButtons(0)).toEqual({ left: false, right: false, jump: false, action: false });
    expect(decodeButtons(BUTTONS.left | BUTTONS.jump)).toEqual({
      left: true,
      right: false,
      jump: true,
      action: false,
    });
  });

  it('cancels opposite directions', () => {
    expect(horizontalIntent(BUTTONS.left | BUTTONS.right)).toBe(0);
    expect(horizontalIntent(BUTTONS.left)).toBe(-1);
    expect(horizontalIntent(BUTTONS.right | BUTTONS.jump)).toBe(1);
    expect(horizontalIntent(0)).toBe(0);
  });
});
