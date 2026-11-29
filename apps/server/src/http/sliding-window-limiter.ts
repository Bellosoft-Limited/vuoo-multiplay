export type LimitResult = { allowed: true } | { allowed: false; retryAfterMs: number };

/**
 * Up to `limit` attempts per key in any window of `windowMs`, in memory (no Redis in the MVP).
 * Refused attempts do not count, so the block does not extend indefinitely.
 */
export class SlidingWindowLimiter {
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly hits = new Map<string, number[]>();
  private lastSweep = 0;

  constructor(limit: number, windowMs: number) {
    this.limit = limit;
    this.windowMs = windowMs;
  }

  hit(key: string, now: number): LimitResult {
    const result = this.check(key, now);
    if (result.allowed) this.hits.set(key, [...(this.hits.get(key) ?? []), now]);
    return result;
  }

  /**
   * Queries the limit without recording an attempt: to count only the ones that fail (realtime, QA-X05).
   * `reserved` adds attempts still in progress, which may turn into failures.
   */
  check(key: string, now: number, reserved = 0): LimitResult {
    this.sweep(now);
    const recent = (this.hits.get(key) ?? []).filter((at) => at > now - this.windowMs);
    if (recent.length > 0) this.hits.set(key, recent);
    else this.hits.delete(key);
    const oldest = recent[0];
    if (recent.length + reserved >= this.limit) {
      // Only reservations, without a recorded failure: the slot comes back when one of them ends.
      return {
        allowed: false,
        retryAfterMs: oldest === undefined ? 0 : oldest + this.windowMs - now,
      };
    }
    return { allowed: true };
  }

  /** Removes keys without attempts in the window, so memory does not grow with unique IPs and e-mails. */
  private sweep(now: number): void {
    if (now - this.lastSweep < this.windowMs) return;
    this.lastSweep = now;
    for (const [key, hits] of this.hits) {
      const last = hits[hits.length - 1];
      if (last === undefined || last <= now - this.windowMs) this.hits.delete(key);
    }
  }

  get size(): number {
    return this.hits.size;
  }
}
