// Turns the phone's button changes into `firewater.input.set` commands (GDD §4) without flooding the server. A change
// goes out at once when the last send is at least MIN_GAP_MS old, otherwise when the gap ends, and the latest buttons
// win. Jump and action presses are never dropped: one pressed and released inside a gap is still sent pressed, then
// released. A local budget keeps the sends under the platform limit (10 messages per second, burst of 20), and a
// failed send that may succeed later is repeated with the latest buttons and any press it carried; not while the
// experience is not running, when every repeat would fail the same way (the phone resends what is held once the
// controls are live again). Pure: the clock and timers are injected.
import { BUTTONS, FIREWATER_COMMANDS, type InputSetPayload } from '../contracts.js';

export const MIN_GAP_MS = 50;
/** Wait before repeating a send that failed but may succeed later (rate limited, not connected, …). */
export const RETRY_MS = MIN_GAP_MS * 2;
/** Local mirror of the platform's per-connection limit, with headroom for the connection's other messages. */
export const BUDGET_PER_SECOND = 9;
export const BUDGET_BURST = 16;
/** Buttons whose press is an event (a jump, a lever toggle), not a held state: a press of these is never dropped. */
const PRESS_BUTTONS = BUTTONS.jump | BUTTONS.action;

export interface InputSenderDeps {
  send(
    type: string,
    payload: InputSetPayload,
  ): Promise<{ ok: boolean; retryable?: boolean | undefined; code?: string | undefined }>;
  now(): number;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

export interface InputSender {
  /** The buttons held now, a bitmask of `BUTTONS`. Sent when it changes. */
  set(buttons: number): void;
  /**
   * Releases everything at once (the page was hidden, or the phone is going away): sends 0 now, ignoring the gap,
   * when the server may hold a pressed button, and drops the presses still to send.
   */
  clear(): void;
  /**
   * Forgets what the server holds, without sending: the server cleared the buttons itself (a new level, a
   * reconnection) or refuses input now (lobby, summaries). `seq` keeps increasing.
   */
  reset(): void;
  /** `clear()`, then sends nothing more. */
  dispose(): void;
}

export function createInputSender(deps: InputSenderDeps): InputSender {
  /** The buttons the player holds now. */
  let wanted = 0;
  /** The buttons of the latest send: what the server ends up holding once every send arrives. */
  let sent = 0;
  /** Jump/action presses the server has not seen yet: pressed since they were last sent as a press. */
  let owed = 0;
  /** The latest send failed: send again even if the buttons did not change. */
  let dirty = false;
  let lastSentAt = Number.NEGATIVE_INFINITY;
  let tokens = BUDGET_BURST;
  let refilledAt = deps.now();
  // `seq` restarts at 1 on every mount, as Stackles' sender does: the server always applies a seq 1, the first send
  // of a fresh sender (GDD §4). Within a mount it only grows, so the server can drop late or repeated sends.
  let seq = 0;
  /** Bumped by `clear()` and `reset()`, so the result of an older send cannot bring its buttons back. */
  let generation = 0;
  let timer: unknown;
  let disposed = false;

  function schedule(ms: number): void {
    if (timer !== undefined) return;
    timer = deps.setTimer(() => {
      timer = undefined;
      flush();
    }, ms);
  }

  function cancelTimer(): void {
    if (timer !== undefined) deps.clearTimer(timer);
    timer = undefined;
  }

  function refill(at: number): void {
    tokens = Math.min(BUDGET_BURST, tokens + ((at - refilledAt) * BUDGET_PER_SECOND) / 1000);
    refilledAt = at;
  }

  function transmit(buttons: number, presses: number): void {
    tokens -= 1;
    lastSentAt = deps.now();
    sent = buttons;
    owed &= ~presses;
    dirty = false;
    seq += 1;
    const sentIn = generation;
    const failed = (retryable: boolean | undefined, code?: string) => {
      if (disposed || sentIn !== generation || retryable === false) return;
      if (code === 'EXPERIENCE_NOT_READY') return;
      // Not delivered: owe its presses again and send the latest buttons once more.
      owed |= presses;
      dirty = true;
      schedule(RETRY_MS);
    };
    deps.send(FIREWATER_COMMANDS.inputSet, { buttons, seq }).then(
      (result) => {
        if (!result.ok) failed(result.retryable, result.code);
      },
      () => {
        failed(true);
      },
    );
  }

  function flush(): void {
    if (disposed || timer !== undefined) return;
    // An owed press the server holds as pressed needs a release first, or it would not see a new press.
    const releaseFirst = owed & sent;
    const pressNow = owed & ~sent;
    const next = (wanted | pressNow) & ~releaseFirst;
    if (next === sent && !dirty) return;
    const at = deps.now();
    refill(at);
    const gapWait = lastSentAt + MIN_GAP_MS - at;
    const budgetWait = tokens >= 1 ? 0 : ((1 - tokens) * 1000) / BUDGET_PER_SECOND;
    const wait = Math.max(gapWait, budgetWait);
    if (wait > 0) {
      schedule(Math.ceil(wait));
      return;
    }
    transmit(next, pressNow);
    // A press sent with its release still pending (or a release before a press) needs one more send.
    flush();
  }

  function clear(): void {
    generation += 1;
    cancelTimer();
    wanted = 0;
    owed = 0;
    if (disposed || (sent === 0 && !dirty)) return;
    refill(deps.now());
    transmit(0, 0);
  }

  return {
    set(buttons) {
      if (disposed) return;
      owed |= buttons & ~wanted & PRESS_BUTTONS;
      wanted = buttons;
      flush();
    },
    clear,
    reset() {
      generation += 1;
      cancelTimer();
      wanted = 0;
      sent = 0;
      owed = 0;
      dirty = false;
    },
    dispose() {
      clear();
      disposed = true;
    },
  };
}
