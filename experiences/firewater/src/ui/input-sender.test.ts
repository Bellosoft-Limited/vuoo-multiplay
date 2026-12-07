import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BUTTONS, FIREWATER_COMMANDS } from '../contracts.js';
import { createInputSender, MIN_GAP_MS, RETRY_MS } from './input-sender.js';

const { left, right, jump, action } = BUTTONS;

describe('input sender', () => {
  const sent: { type: string; buttons: number; seq: number; at: number }[] = [];
  let results: { ok: boolean; retryable?: boolean; code?: string }[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    sent.length = 0;
    results = [];
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function make() {
    return createInputSender({
      send: (type, payload) => {
        sent.push({ type, ...payload, at: Date.now() });
        return Promise.resolve(results.shift() ?? { ok: true });
      },
      now: () => Date.now(),
      setTimer: (run, ms) => setTimeout(run, ms),
      clearTimer: (handle) => {
        clearTimeout(handle as ReturnType<typeof setTimeout>);
      },
    });
  }

  const masks = () => sent.map((entry) => entry.buttons);

  it('sends the first change at once as firewater.input.set, from seq 1', () => {
    make().set(right);
    expect(sent).toEqual([
      { type: FIREWATER_COMMANDS.inputSet, buttons: right, seq: 1, at: Date.now() },
    ]);
  });

  it('never resends the same buttons', () => {
    const sender = make();
    sender.set(right);
    sender.set(right);
    vi.advanceTimersByTime(500);
    expect(masks()).toEqual([right]);
  });

  it('spaces sends at least MIN_GAP_MS apart and lets the latest buttons win', () => {
    const sender = make();
    sender.set(right);
    sender.set(left);
    sender.set(left | right);
    sender.set(left);
    vi.advanceTimersByTime(MIN_GAP_MS - 1);
    expect(masks()).toEqual([right]);
    vi.advanceTimersByTime(1);
    expect(masks()).toEqual([right, left]);
    vi.advanceTimersByTime(500);
    expect(masks()).toEqual([right, left]);
  });

  it('increases seq on every send', () => {
    const sender = make();
    for (const buttons of [right, right | jump, right, 0, left]) {
      sender.set(buttons);
      vi.advanceTimersByTime(MIN_GAP_MS);
    }
    expect(sent.map((entry) => entry.seq)).toEqual([1, 2, 3, 4, 5]);
  });

  it('never drops a jump pressed and released inside one gap: pressed, then released', () => {
    const sender = make();
    sender.set(right);
    vi.advanceTimersByTime(10);
    sender.set(right | jump);
    vi.advanceTimersByTime(10);
    sender.set(right);
    vi.advanceTimersByTime(500);
    expect(masks()).toEqual([right, right | jump, right]);
    for (let i = 1; i < sent.length; i += 1) {
      expect((sent[i]?.at ?? 0) - (sent[i - 1]?.at ?? 0)).toBeGreaterThanOrEqual(MIN_GAP_MS);
    }
  });

  it('never drops an action tap either, even when other buttons changed meanwhile', () => {
    const sender = make();
    sender.set(left);
    sender.set(left | action);
    sender.set(left);
    sender.set(right);
    vi.advanceTimersByTime(500);
    expect(masks()).toEqual([left, right | action, right]);
  });

  it('sends a release first when a held jump is released and pressed again inside a gap', () => {
    const sender = make();
    sender.set(jump);
    sender.set(0);
    sender.set(jump);
    vi.advanceTimersByTime(500);
    // The server sees two presses, and the finger still holds jump at the end.
    expect(masks()).toEqual([jump, 0, jump]);
  });

  it('keeps the server within the platform limit while the player hammers the buttons', () => {
    const sender = make();
    // A token bucket like the server's: 10 per second, burst of 20.
    let tokens = 20;
    let last = Date.now();
    let refused = 0;
    const check = () => {
      for (const entry of sent.splice(0)) {
        tokens = Math.min(20, tokens + ((entry.at - last) * 10) / 1000);
        last = entry.at;
        if (tokens >= 1) tokens -= 1;
        else refused += 1;
      }
    };
    let total = 0;
    for (let i = 0; i < 400; i += 1) {
      sender.set(i % 2 === 0 ? jump | right : left);
      vi.advanceTimersByTime(25);
      total += sent.length;
      check();
    }
    expect(refused).toBe(0);
    // 10 s of hammering still gets about nine sends a second through.
    expect(total).toBeGreaterThan(80);
  });

  it('repeats a failed send with the latest buttons', async () => {
    const sender = make();
    results = [{ ok: false, retryable: true }];
    sender.set(right);
    await vi.advanceTimersByTimeAsync(RETRY_MS + 10);
    expect(masks()).toEqual([right, right]);
    expect(sent.map((entry) => entry.seq)).toEqual([1, 2]);
  });

  it('delivers a press again when the send that carried it failed', async () => {
    const sender = make();
    results = [{ ok: false, retryable: true }];
    sender.set(jump);
    sender.set(0);
    await vi.advanceTimersByTimeAsync(500);
    expect(masks()).toEqual([jump, 0, jump, 0]);
  });

  it('does not repeat a refusal that is not retryable', async () => {
    const sender = make();
    results = [{ ok: false, retryable: false }];
    sender.set(right);
    await vi.advanceTimersByTimeAsync(1000);
    expect(masks()).toEqual([right]);
  });

  it('does not repeat a send refused because the experience is not running', async () => {
    const sender = make();
    results = [{ ok: false, retryable: true, code: 'EXPERIENCE_NOT_READY' }];
    sender.set(right | jump);
    await vi.advanceTimersByTimeAsync(2000);
    expect(masks()).toEqual([right | jump]);
    // The phone resends what is held once its controls are live again.
    sender.reset();
    sender.set(left);
    expect(sent.at(-1)).toMatchObject({ buttons: left, seq: 2 });
  });

  it('clear() sends 0 at once, inside the gap, and drops pending presses', () => {
    const sender = make();
    sender.set(right);
    sender.set(right | jump);
    sender.clear();
    expect(masks()).toEqual([right, 0]);
    vi.advanceTimersByTime(500);
    expect(masks()).toEqual([right, 0]);
  });

  it('clear() sends nothing when nothing is held', () => {
    const sender = make();
    sender.clear();
    sender.set(right);
    vi.advanceTimersByTime(100);
    sender.set(0);
    vi.advanceTimersByTime(100);
    sender.clear();
    expect(masks()).toEqual([right, 0]);
  });

  it('reset() forgets the held buttons without sending, and seq keeps growing', () => {
    const sender = make();
    sender.set(right);
    sender.set(0);
    sender.reset();
    vi.advanceTimersByTime(500);
    expect(masks()).toEqual([right]);
    sender.set(right);
    expect(sent.at(-1)).toMatchObject({ buttons: right, seq: 2 });
  });

  it('dispose() releases what is held and then sends nothing', async () => {
    const sender = make();
    sender.set(right | jump);
    sender.dispose();
    sender.set(left);
    await vi.advanceTimersByTimeAsync(500);
    expect(masks()).toEqual([right | jump, 0]);
  });

  it('dispose() sends nothing when nothing is held', () => {
    const sender = make();
    sender.dispose();
    expect(sent).toHaveLength(0);
  });
});
