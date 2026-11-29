import { describe, expect, it } from 'vitest';

import { TokenBucket } from './rate-limit.js';

describe('TokenBucket', () => {
  it('releases the burst, refuses the excess and refills at the configured rate', () => {
    const bucket = new TokenBucket(10, 3, 0);
    expect([1, 2, 3, 4].map(() => bucket.take(0))).toEqual([true, true, true, false]);
    expect(bucket.take(100)).toBe(true);
    expect(bucket.take(100)).toBe(false);
  });

  it('is only full again after refilling the whole burst', () => {
    const bucket = new TokenBucket(10, 2, 0);
    bucket.take(0);
    expect(bucket.isFull(50)).toBe(false);
    expect(bucket.isFull(100)).toBe(true);
  });
});
