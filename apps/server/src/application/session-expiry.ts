// Periodic check for the expiry of open sessions (ADR-0006).
// Runs at startup, for sessions that expired while the server was stopped, and then every
// interval. A run does not start until the previous one has finished.

export interface SessionExpiryRunner {
  expireSessions(): Promise<{ expired: readonly unknown[]; failures: readonly unknown[] }>;
}

export interface SessionExpiryOptions {
  runner: SessionExpiryRunner;
  intervalMs: number;
  onExpired?: (count: number) => void;
  onError: (error: unknown) => void;
}

export interface SessionExpirySchedule {
  /** Promise of the run in progress, if any (tests and shutdown wait for it). */
  readonly running: Promise<void> | undefined;
  /** Stops the schedule and waits for the run in progress. */
  stop(): Promise<void>;
}

export function startSessionExpiry(options: SessionExpiryOptions): SessionExpirySchedule {
  let running: Promise<void> | undefined;
  let stopped = false;

  function tick(): void {
    if (stopped || running) return;
    running = options.runner
      .expireSessions()
      .then(
        ({ expired, failures }) => {
          if (expired.length > 0) options.onExpired?.(expired.length);
          for (const failure of failures) options.onError(failure);
        },
        (error: unknown) => {
          options.onError(error);
        },
      )
      .finally(() => {
        running = undefined;
      });
  }

  const timer = setInterval(tick, options.intervalMs);
  // Does not keep the process alive just for this check.
  timer.unref();
  tick();

  return {
    get running() {
      return running;
    },
    async stop() {
      stopped = true;
      clearInterval(timer);
      await running;
    },
  };
}
