import { describe, expect, it } from 'vitest';

import { DEFAULT_BACKOFF, assertBackoffOptions, reconnectDelay } from './backoff.js';

// Exponential backoff with jitter, from 0.5 s up to 10 s (ADR-0002).

describe('reconnectDelay', () => {
  it('defaults to 0.5 s up to 10 s', () => {
    expect(DEFAULT_BACKOFF).toEqual({ initialDelayMs: 500, maxDelayMs: 10_000 });
  });

  it('ceiling doubles each attempt up to 10 s; floor stays at 0.5 s', () => {
    const ceilings = [0, 1, 2, 3, 4, 5, 6].map((attempt) =>
      reconnectDelay(attempt, DEFAULT_BACKOFF, () => 1),
    );
    expect(ceilings).toEqual([1_000, 2_000, 4_000, 8_000, 10_000, 10_000, 10_000]);
    for (const attempt of [0, 3, 10, 1_000]) {
      expect(reconnectDelay(attempt, DEFAULT_BACKOFF, () => 0)).toBe(500);
    }
  });

  it('jitter: uniform draw between the floor and the ceiling of the attempt', () => {
    expect(reconnectDelay(0, DEFAULT_BACKOFF, () => 0.5)).toBe(750);
    expect(reconnectDelay(2, DEFAULT_BACKOFF, () => 0.25)).toBe(1_375);
    expect(reconnectDelay(9, DEFAULT_BACKOFF, () => 0.5)).toBe(5_250);
  });

  it('with Math.random, always within 0.5 s to 10 s and spread out', () => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const samples = Array.from({ length: 200 }, () => reconnectDelay(attempt));
      for (const delay of samples) {
        expect(delay).toBeGreaterThanOrEqual(500);
        expect(delay).toBeLessThanOrEqual(10_000);
      }
      expect(new Set(samples).size).toBeGreaterThan(1);
    }
  });

  it('values outside [0, 1) and absurd attempts do not escape the range', () => {
    expect(reconnectDelay(-3, DEFAULT_BACKOFF, () => 5)).toBe(1_000);
    expect(reconnectDelay(Number.MAX_SAFE_INTEGER, DEFAULT_BACKOFF, () => -1)).toBe(500);
    expect(reconnectDelay(5_000, DEFAULT_BACKOFF, () => 0.999)).toBeLessThanOrEqual(10_000);
  });

  it('rejects invalid configuration', () => {
    expect(() => {
      assertBackoffOptions({ initialDelayMs: 0, maxDelayMs: 10 });
    }).toThrow(RangeError);
    expect(() => {
      assertBackoffOptions({ initialDelayMs: 500, maxDelayMs: 100 });
    }).toThrow(RangeError);
    expect(() => {
      assertBackoffOptions({ initialDelayMs: 500, maxDelayMs: 500 });
    }).not.toThrow();
  });
});
