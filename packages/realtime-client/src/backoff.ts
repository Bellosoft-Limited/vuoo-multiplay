/**
 * Wait between reconnection attempts: exponential backoff with jitter, from 0.5 s up to 10 s (ADR-0002; docs/realtime-protocol.md §12).
 *
 * Attempt `n` (starting at 0) draws a uniform value between `initialDelayMs` and
 * `min(maxDelayMs, initialDelayMs × 2^(n+1))`. The floor avoids reconnecting in bursts; the draw already
 * at the first attempt spreads over time the clients that dropped together (for example, on a server restart).
 */
export interface BackoffOptions {
  initialDelayMs: number;
  maxDelayMs: number;
}

export const DEFAULT_BACKOFF: Readonly<BackoffOptions> = {
  initialDelayMs: 500,
  maxDelayMs: 10_000,
};

export function assertBackoffOptions(options: BackoffOptions): void {
  const { initialDelayMs, maxDelayMs } = options;
  if (!Number.isFinite(initialDelayMs) || initialDelayMs <= 0) {
    throw new RangeError('initialDelayMs must be a positive number');
  }
  if (!Number.isFinite(maxDelayMs) || maxDelayMs < initialDelayMs) {
    throw new RangeError('maxDelayMs must be a number not less than initialDelayMs');
  }
}

/**
 * Wait, in ms, before attempt `attempt` (0 = first reconnection).
 * `random` returns a value in [0, 1), like `Math.random`; it is injectable for tests.
 */
export function reconnectDelay(
  attempt: number,
  options: BackoffOptions = DEFAULT_BACKOFF,
  random: () => number = Math.random,
): number {
  const { initialDelayMs, maxDelayMs } = options;
  const exponent = Math.max(0, Math.floor(attempt)) + 1;
  const ceiling = Math.min(maxDelayMs, initialDelayMs * 2 ** exponent);
  const sample = Math.min(Math.max(random(), 0), 1);
  return Math.round(initialDelayMs + sample * (ceiling - initialDelayMs));
}
