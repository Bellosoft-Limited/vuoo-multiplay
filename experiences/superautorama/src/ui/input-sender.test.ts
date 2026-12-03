import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SUPERAUTORAMA_COMMANDS } from '../contracts.js';
import { createInputSender, initialSeq, MIN_GAP_MS } from './input-sender.js';

describe('input sender', () => {
  const sent: { type: string; level: number; seq: number; at: number }[] = [];
  let result: { ok: boolean; retryable?: boolean } = { ok: true };

  beforeEach(() => {
    vi.useFakeTimers();
    sent.length = 0;
    result = { ok: true };
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function make(firstSeq?: number) {
    return createInputSender({
      send: (type, payload) => {
        sent.push({ type, ...payload, at: Date.now() });
        return Promise.resolve(result);
      },
      now: () => Date.now(),
      setTimer: (run, ms) => setTimeout(run, ms),
      clearTimer: (handle) => {
        clearTimeout(handle as ReturnType<typeof setTimeout>);
      },
      ...(firstSeq === undefined ? {} : { firstSeq }),
    });
  }

  it('sends the first change immediately as superautorama.throttle.set', () => {
    make().set(8);
    expect(sent).toEqual([
      { type: SUPERAUTORAMA_COMMANDS.throttleSet, level: 8, seq: 1, at: Date.now() },
    ]);
  });

  it('sends nothing while the level does not change', () => {
    const sender = make();
    sender.set(0);
    sender.set(8);
    sender.set(8);
    vi.advanceTimersByTime(1000);
    expect(sent.map((entry) => entry.level)).toEqual([8]);
  });

  it('coalesces changes inside the gap: the latest level wins', () => {
    const sender = make();
    sender.set(8);
    sender.set(3);
    sender.set(5);
    vi.advanceTimersByTime(MIN_GAP_MS - 1);
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sent.map((entry) => entry.level)).toEqual([8, 5]);
    expect(sent.map((entry) => entry.seq)).toEqual([1, 2]);
  });

  it('drops a change that returns to the delivered level before the gap ends', () => {
    const sender = make();
    sender.set(8);
    sender.set(0);
    sender.set(8);
    vi.advanceTimersByTime(500);
    expect(sent.map((entry) => entry.level)).toEqual([8]);
  });

  it('keeps a quick tap: press and release are both delivered', () => {
    const sender = make();
    sender.set(8);
    vi.advanceTimersByTime(30);
    sender.set(0);
    vi.advanceTimersByTime(500);
    expect(sent.map((entry) => entry.level)).toEqual([8, 0]);
  });

  it('stays at or below eight commands per second while the player hammers the trigger', () => {
    const sender = make();
    for (let i = 0; i < 80; i += 1) {
      sender.set(i % 2 === 0 ? 8 : 0);
      vi.advanceTimersByTime(25);
    }
    for (let i = 1; i < sent.length; i += 1) {
      expect((sent[i]?.at ?? 0) - (sent[i - 1]?.at ?? 0)).toBeGreaterThanOrEqual(MIN_GAP_MS);
    }
    const start = sent[0]?.at ?? 0;
    expect(sent.filter((entry) => entry.at < start + 1000).length).toBeLessThanOrEqual(8);
  });

  it('increases seq on every send, from the given start', () => {
    const sender = make(1000);
    for (const level of [8, 0, 8, 2]) {
      sender.set(level);
      vi.advanceTimersByTime(MIN_GAP_MS);
    }
    expect(sent.map((entry) => entry.seq)).toEqual([1001, 1002, 1003, 1004]);
  });

  it('retries the latest level after a failed send', async () => {
    const sender = make();
    result = { ok: false, retryable: true };
    sender.set(8);
    await vi.advanceTimersByTimeAsync(10);
    result = { ok: true };
    sender.set(6);
    await vi.advanceTimersByTimeAsync(500);
    expect(sent.map((entry) => entry.level)).toEqual([8, 6]);
    expect(sent[1]?.seq).toBe(2);
  });

  it('resends the same level after a failure even if it did not change', async () => {
    const sender = make();
    result = { ok: false, retryable: true };
    sender.set(8);
    await vi.advanceTimersByTimeAsync(10);
    result = { ok: true };
    await vi.advanceTimersByTimeAsync(500);
    expect(sent.map((entry) => entry.level)).toEqual([8, 8]);
  });

  it('does not retry a refusal that is not retryable', async () => {
    const sender = make();
    result = { ok: false, retryable: false };
    sender.set(8);
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent).toHaveLength(1);
  });

  it('forgets the delivered level on reset without sending', () => {
    const sender = make();
    sender.set(8);
    sender.set(0);
    sender.reset();
    vi.advanceTimersByTime(500);
    expect(sent.map((entry) => entry.level)).toEqual([8]);
    sender.set(8);
    expect(sent.map((entry) => entry.level)).toEqual([8, 8]);
  });

  it('sends nothing after dispose', () => {
    const sender = make();
    sender.set(8);
    sender.set(0);
    sender.dispose();
    vi.advanceTimersByTime(500);
    expect(sent).toHaveLength(1);
  });

  it('starts seq from the clock, so a reloaded phone stays ahead of its earlier sends', () => {
    const before = initialSeq(1_000_000);
    // At most one send per MIN_GAP_MS since then: fewer than the clock advanced.
    const sendsSince = Math.floor(60_000 / MIN_GAP_MS);
    expect(initialSeq(1_060_000)).toBeGreaterThan(before + sendsSince);
  });
});
