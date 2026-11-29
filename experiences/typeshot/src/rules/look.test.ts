import { describe, expect, it } from 'vitest';

import { PLAYER_COLORS, SHIP_COUNT, lookFor } from './look.js';

describe('lookFor', () => {
  it('has 12 colours and 3 ships', () => {
    expect(PLAYER_COLORS).toHaveLength(12);
    expect(SHIP_COUNT).toBe(3);
  });

  it('gives the first 36 players unique combinations', () => {
    const seen = new Set<string>();
    for (let n = 0; n < 36; n += 1) {
      const { c, s } = lookFor(n);
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThan(12);
      expect(s).toBeLessThan(3);
      seen.add(`${c}:${s}`);
    }
    expect(seen.size).toBe(36);
  });

  it('shifts the ship after each colour lap', () => {
    expect(lookFor(0)).toEqual({ c: 0, s: 0 });
    expect(lookFor(12)).toEqual({ c: 0, s: 1 });
  });
});
