// Turns button changes into `stackles.input.set` commands without flooding the server: the first change
// goes out immediately, later ones are spaced at least MIN_GAP_MS apart and in order (so a quick tap is
// never swallowed), and a failed send is retried with the latest state. Pure: timers are injected.
import { STACKLES_COMMANDS, type InputSetPayload } from '../contracts.js';

export const MIN_GAP_MS = 50;
/** More than this many queued states are collapsed: only the newest ones matter. */
const MAX_QUEUE = 3;

export interface InputSenderDeps {
  send(type: string, payload: InputSetPayload): Promise<{ ok: boolean; retryable?: boolean }>;
  now(): number;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

export interface InputSender {
  /** Latest button bitmask held by the player. */
  set(mask: number): void;
  dispose(): void;
}

export function createInputSender(deps: InputSenderDeps): InputSender {
  const queue: number[] = [];
  let lastQueuedOrSent = 0;
  let lastSentAt = Number.NEGATIVE_INFINITY;
  let seq = 0;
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
    if (disposed || queue.length === 0 || timer !== undefined) return;
    const wait = lastSentAt + MIN_GAP_MS - deps.now();
    if (wait > 0) {
      schedule(wait);
      return;
    }
    const buttons = queue.shift() ?? 0;
    lastSentAt = deps.now();
    seq += 1;
    void deps.send(STACKLES_COMMANDS.inputSet, { buttons, seq }).then((result) => {
      if (disposed || result.ok || result.retryable === false) return;
      // Not delivered: put the newest wanted state back so the server ends up with the right one.
      if (queue.length === 0) queue.push(lastQueuedOrSent);
      schedule(MIN_GAP_MS * 2);
    });
    flush();
  }

  return {
    set(mask) {
      if (disposed || mask === lastQueuedOrSent) return;
      lastQueuedOrSent = mask;
      queue.push(mask);
      if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE);
      flush();
    },
    dispose() {
      disposed = true;
      if (timer !== undefined) deps.clearTimer(timer);
      timer = undefined;
      queue.length = 0;
    },
  };
}
