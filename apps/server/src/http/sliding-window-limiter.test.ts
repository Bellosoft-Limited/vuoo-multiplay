import { describe, expect, it } from 'vitest';
import { SlidingWindowLimiter } from './sliding-window-limiter.js';

describe('SlidingWindowLimiter', () => {
  it('allows 5 attempts per minute and refuses the 6th', () => {
    const limiter = new SlidingWindowLimiter(5, 60_000);
    for (let i = 0; i < 5; i++) expect(limiter.hit('ip:1', i * 1000).allowed).toBe(true);
    expect(limiter.hit('ip:1', 5000)).toEqual({ allowed: false, retryAfterMs: 55_000 });
  });

  it('frees up when the oldest attempt leaves the window', () => {
    const limiter = new SlidingWindowLimiter(5, 60_000);
    for (let i = 0; i < 5; i++) limiter.hit('ip:1', i * 1000);
    expect(limiter.hit('ip:1', 59_999).allowed).toBe(false);
    expect(limiter.hit('ip:1', 60_000).allowed).toBe(true);
    expect(limiter.hit('ip:1', 60_001).allowed).toBe(false);
  });

  it('does not allow a burst at the window turnover (unlike a fixed window)', () => {
    const limiter = new SlidingWindowLimiter(5, 60_000);
    for (let i = 0; i < 5; i++) limiter.hit('ip:1', 59_000 + i);
    expect(limiter.hit('ip:1', 61_000).allowed).toBe(false);
  });

  it('check queries the limit without recording an attempt', () => {
    const limiter = new SlidingWindowLimiter(2, 60_000);
    for (let i = 0; i < 5; i++) expect(limiter.check('ip:1', i).allowed).toBe(true);
    limiter.hit('ip:1', 10);
    limiter.hit('ip:1', 20);
    expect(limiter.check('ip:1', 30)).toEqual({ allowed: false, retryAfterMs: 59_980 });
    expect(limiter.check('ip:1', 60_010).allowed).toBe(true);
  });

  it('check adds the reserved attempts to the recorded ones', () => {
    const limiter = new SlidingWindowLimiter(2, 60_000);
    expect(limiter.check('ip:1', 0, 1).allowed).toBe(true);
    expect(limiter.check('ip:1', 0, 2)).toEqual({ allowed: false, retryAfterMs: 0 });
    limiter.hit('ip:1', 10);
    expect(limiter.check('ip:1', 20, 1)).toEqual({ allowed: false, retryAfterMs: 59_990 });
  });

  it('counts each key separately', () => {
    const limiter = new SlidingWindowLimiter(1, 60_000);
    expect(limiter.hit('ip:1', 0).allowed).toBe(true);
    expect(limiter.hit('ip:2', 0).allowed).toBe(true);
    expect(limiter.hit('ip:1', 1).allowed).toBe(false);
  });

  it('discards inactive keys', () => {
    const limiter = new SlidingWindowLimiter(5, 60_000);
    for (let i = 0; i < 100; i++) limiter.hit(`ip:${i}`, 0);
    limiter.hit('ip:new', 120_000);
    expect(limiter.size).toBe(1);
  });
});
