// Turns throttle changes into `superautorama.throttle.set` commands without flooding the server (GDD §4): a level
// is sent only when it differs from the last one delivered, at least MIN_GAP_MS apart (latest value wins, at most
// 8 per second against the platform limit of 10), with an increasing `seq`, and the latest level is retried after
// a failed send. Pure: the clock and timers are injected.
import { SUPERAUTORAMA_COMMANDS, THROTTLE_MAX, type ThrottleSetPayload } from '../contracts.js';

export const MIN_GAP_MS = 125;
const MAX_SEQ = 2_147_483_647;

export interface InputSenderDeps {
  send(type: string, payload: ThrottleSetPayload): Promise<{ ok: boolean; retryable?: boolean }>;
  now(): number;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  /** First `seq` minus one. Pass a clock-derived value so a reloaded phone keeps counting up (see `initialSeq`). */
  firstSeq?: number;
}

export interface InputSender {
  /** The level the player wants now, 0..THROTTLE_MAX. */
  set(level: number): void;
  /**
   * Forgets the level last delivered without sending anything (the server resets every car for a new race, and
   * refuses throttle outside countdown and racing). `seq` keeps increasing.
   */
  reset(): void;
  dispose(): void;
}

/**
 * A starting `seq` that grows with the clock faster than sends can (one every 100 ms against one per MIN_GAP_MS at
 * most), so the sends of a reloaded phone are still newer than everything it sent before.
 */
export function initialSeq(nowMs: number): number {
  return Math.floor(nowMs / 100) % 2 ** 30;
}

export function createInputSender(deps: InputSenderDeps): InputSender {
  let wanted = 0;
  /** Level the server last acknowledged or is being sent; `null` when unknown (after a failure). */
  let delivered: number | null = 0;
  let lastSentAt = Number.NEGATIVE_INFINITY;
  let seq = deps.firstSeq ?? 0;
  let timer: unknown;
  let disposed = false;

  function schedule(ms: number): void {
    if (timer !== undefined) return;
    timer = deps.setTimer(() => {
      timer = undefined;
      flush();
    }, ms);
  }

  function flush(): void {
    if (disposed || timer !== undefined || wanted === delivered) return;
    const wait = lastSentAt + MIN_GAP_MS - deps.now();
    if (wait > 0) {
      schedule(wait);
      return;
    }
    const level = wanted;
    delivered = level;
    lastSentAt = deps.now();
    seq = seq >= MAX_SEQ ? 1 : seq + 1;
    const sent = deps.send(SUPERAUTORAMA_COMMANDS.throttleSet, { level, seq });
    void sent.then(
      (result) => {
        if (result.ok || disposed) return;
        if (result.retryable === false) return;
        failed(level);
      },
      () => {
        failed(level);
      },
    );
  }

  function failed(level: number): void {
    if (disposed || delivered !== level) return;
    // Not delivered: the server may hold an older level, so send the latest one again.
    delivered = null;
    flush();
  }

  return {
    set(level) {
      if (disposed) return;
      wanted = Math.min(Math.max(Math.round(level), 0), THROTTLE_MAX);
      flush();
    },
    reset() {
      wanted = 0;
      delivered = 0;
      if (timer !== undefined) deps.clearTimer(timer);
      timer = undefined;
    },
    dispose() {
      disposed = true;
      if (timer !== undefined) deps.clearTimer(timer);
      timer = undefined;
    },
  };
}
