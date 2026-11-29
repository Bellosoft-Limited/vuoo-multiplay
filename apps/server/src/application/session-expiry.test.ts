import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { startSessionExpiry, type SessionExpirySchedule } from './session-expiry.js';

describe('periodic session expiry check', () => {
  let schedule: SessionExpirySchedule | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(async () => {
    await schedule?.stop();
    schedule = undefined;
    vi.useRealTimers();
  });

  it('runs at startup and then at every interval', async () => {
    const expireSessions = vi.fn(() => Promise.resolve({ expired: ['s1'], failures: [] }));
    const onExpired = vi.fn();
    schedule = startSessionExpiry({
      runner: { expireSessions },
      intervalMs: 1000,
      onExpired,
      onError: () => {},
    });
    await schedule.running;
    expect(expireSessions).toHaveBeenCalledTimes(1);
    expect(onExpired).toHaveBeenCalledWith(1);

    await vi.advanceTimersByTimeAsync(2000);
    expect(expireSessions).toHaveBeenCalledTimes(3);
  });

  it('does not overlap runs: waits for the previous one to finish', async () => {
    let finish: () => void = () => {};
    const expireSessions = vi.fn(
      () =>
        new Promise<{ expired: string[]; failures: unknown[] }>((resolve) => {
          finish = () => {
            resolve({ expired: [], failures: [] });
          };
        }),
    );
    schedule = startSessionExpiry({
      runner: { expireSessions },
      intervalMs: 1000,
      onError: () => {},
    });

    await vi.advanceTimersByTimeAsync(5000);
    expect(expireSessions).toHaveBeenCalledTimes(1);
    finish();
    await schedule.running;
    await vi.advanceTimersByTimeAsync(1000);
    expect(expireSessions).toHaveBeenCalledTimes(2);
    finish();
  });

  it('reports room and run failures without stopping the schedule', async () => {
    const errors: unknown[] = [];
    const expireSessions = vi
      .fn<() => Promise<{ expired: string[]; failures: unknown[] }>>()
      .mockResolvedValueOnce({ expired: [], failures: ['room'] })
      .mockRejectedValueOnce(new Error('database down'))
      .mockResolvedValue({ expired: [], failures: [] });
    schedule = startSessionExpiry({
      runner: { expireSessions },
      intervalMs: 1000,
      onError: (error) => errors.push(error),
    });

    await vi.advanceTimersByTimeAsync(2000);
    expect(errors).toEqual(['room', new Error('database down')]);
    expect(expireSessions).toHaveBeenCalledTimes(3);
  });

  it('stop waits for the run in progress and stops the schedule', async () => {
    const expireSessions = vi.fn(() => Promise.resolve({ expired: [], failures: [] }));
    schedule = startSessionExpiry({
      runner: { expireSessions },
      intervalMs: 1000,
      onError: () => {},
    });
    await schedule.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(expireSessions).toHaveBeenCalledTimes(1);
  });
});
