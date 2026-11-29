import { describe, expect, it } from 'vitest';

import { mulberry32, seedFromRandom } from './random.js';

describe('mulberry32', () => {
  it('produces the same sequence for the same seed', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const seqA = Array.from({ length: 20 }, () => a());
    const seqB = Array.from({ length: 20 }, () => b());
    expect(seqA).toEqual(seqB);
  });

  it('differs between seeds and stays within [0, 1)', () => {
    const a = mulberry32(1);
    const b = mulberry32(2);
    expect(a()).not.toBe(b());
    const r = mulberry32(123456);
    for (let i = 0; i < 1000; i += 1) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('seedFromRandom', () => {
  it('returns a 32-bit unsigned integer', () => {
    expect(seedFromRandom(() => 0)).toBe(0);
    expect(seedFromRandom(() => 0.5)).toBe(2147483648);
    expect(seedFromRandom(() => 0.999999999)).toBeLessThanOrEqual(4294967295);
  });
});
