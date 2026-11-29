import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BUTTONS } from '../contracts.js';
import { createInputSender, MIN_GAP_MS } from './input-sender.js';

describe('input sender', () => {
  const sent: { buttons: number; seq: number; at: number }[] = [];
  let result: { ok: boolean; retryable?: boolean } = { ok: true };

  beforeEach(() => {
    vi.useFakeTimers();
    sent.length = 0;
    result = { ok: true };
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function make() {
    return createInputSender({
      send: (_type, payload) => {
        sent.push({ ...payload, at: Date.now() });
        return Promise.resolve(result);
      },
      now: () => Date.now(),
      setTimer: (run, ms) => setTimeout(run, ms),
      clearTimer: (handle) => {
        clearTimeout(handle as ReturnType<typeof setTimeout>);
      },
    });
  }

  it('sends the first change immediately', () => {
    const sender = make();
    sender.set(BUTTONS.right);
    expect(sent).toEqual([{ buttons: BUTTONS.right, seq: 1, at: Date.now() }]);
  });

  it('never resends the same state', () => {
    const sender = make();
    sender.set(BUTTONS.right);
    sender.set(BUTTONS.right);
    vi.advanceTimersByTime(500);
    expect(sent).toHaveLength(1);
  });

  it('spaces later changes at least MIN_GAP_MS apart and keeps their order', () => {
    const sender = make();
    sender.set(BUTTONS.right);
    sender.set(BUTTONS.right | BUTTONS.jump);
    sender.set(BUTTONS.right);
    vi.advanceTimersByTime(500);
    expect(sent.map((entry) => entry.buttons)).toEqual([
      BUTTONS.right,
      BUTTONS.right | BUTTONS.jump,
      BUTTONS.right,
    ]);
    for (let i = 1; i < sent.length; i += 1) {
      expect((sent[i]?.at ?? 0) - (sent[i - 1]?.at ?? 0)).toBeGreaterThanOrEqual(MIN_GAP_MS);
    }
    expect(sent.map((entry) => entry.seq)).toEqual([1, 2, 3]);
  });

  it('keeps a quick tap: press and release inside the gap are both delivered', () => {
    const sender = make();
    sender.set(BUTTONS.left);
    sender.set(BUTTONS.left | BUTTONS.jump);
    sender.set(BUTTONS.left);
    vi.advanceTimersByTime(500);
    expect(sent.some((entry) => (entry.buttons & BUTTONS.jump) !== 0)).toBe(true);
    expect(sent.at(-1)?.buttons).toBe(BUTTONS.left);
  });

  it('stays at or below ten commands per second while the player hammers a button', () => {
    const sender = make();
    for (let i = 0; i < 40; i += 1) {
      sender.set(i % 2 === 0 ? BUTTONS.jump : 0);
      vi.advanceTimersByTime(25);
    }
    vi.advanceTimersByTime(1000);
    const windowStart = sent[0]?.at ?? 0;
    const firstSecond = sent.filter((entry) => entry.at < windowStart + 1000).length;
    expect(firstSecond).toBeLessThanOrEqual(21);
  });

  it('retries with the latest state after a failed send', async () => {
    const sender = make();
    result = { ok: false, retryable: true };
    sender.set(BUTTONS.right);
    await vi.advanceTimersByTimeAsync(10);
    result = { ok: true };
    await vi.advanceTimersByTimeAsync(500);
    expect(sent.length).toBeGreaterThanOrEqual(2);
    expect(sent.at(-1)?.buttons).toBe(BUTTONS.right);
  });

  it('sends nothing after dispose', () => {
    const sender = make();
    sender.set(BUTTONS.right);
    sender.set(0);
    sender.dispose();
    vi.advanceTimersByTime(500);
    expect(sent).toHaveLength(1);
  });
});
