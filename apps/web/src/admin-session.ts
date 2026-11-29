import type { ServerMessage } from '@vuoo/contracts';
import { createExperienceClient, type ExperienceClient } from '@vuoo/experience-sdk/client';
import {
  createRealtimeConnection,
  createSequenceGuard,
  reconnectDelay,
  DEFAULT_BACKOFF,
  type RealtimeConnection,
  type RealtimeSocketFactory,
} from '@vuoo/realtime-client';

// Admin realtime session (ADR-0008): connects the host realtime connection to the SDK experience client,
// which mounts the experience's `controller` entrypoint in host mode (the viewer comes from the snapshot). The Admin credential is valid for a single connection
// (ADR-0004, docs/realtime-protocol.md §6.3), so when the connection drops this session requests a new one through the API
// instead of presenting the old one again. Nothing is decided here: state, lifecycle and results come from the server.

export type AdminConnection =
  | { status: 'connecting' }
  | { status: 'connected' }
  /** Temporary drop: the screen keeps the last state and requests a new credential on its own. */
  | { status: 'reconnecting' }
  | { status: 'ended'; reason: 'room-closed' | 'unavailable' };

export interface AdminSessionOptions {
  /** WebSocket address, without credential. */
  url: string;
  /** Requests a single-use credential; one per connection. */
  fetchCredential: () => Promise<string>;
  /** `fetchCredential` failures worth retrying (network); the others end the session. */
  isRetryable: (error: unknown) => boolean;
  createSocket?: RealtimeSocketFactory;
  random?: () => number;
  /** Join URL of a public code, for the creator's big screen (`context.join`, ADR-0008). */
  joinUrlFor?: (publicCode: string) => string;
}

export interface AdminSession {
  readonly client: ExperienceClient;
  getConnection: () => AdminConnection;
  subscribe: (listener: () => void) => () => void;
  start(): void;
  /** Closes the connection and releases the client; the session is not reused. */
  stop(): void;
}

/** Consecutive refusals that may still be an expired credential on the way; after that, give up. */
const MAX_REFUSALS = 3;

export function createAdminSession(options: AdminSessionOptions): AdminSession {
  const random = options.random ?? Math.random;
  let connectionState: AdminConnection = { status: 'connecting' };
  const listeners = new Set<() => void>();
  let connection: RealtimeConnection | undefined;
  /** Identifies the current connection: anything coming from a previous one (already stopped) is ignored. */
  let generation = 0;
  let stopped = false;
  let everConnected = false;
  /** Consecutive attempts without an accepted connection; sets the delay between credential requests. */
  let failures = 0;
  let refusals = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  /** A function, not a direct read: after an `await` the session may have been stopped or switched connection. */
  const isCurrent = (id: number) => !stopped && id === generation;

  function update(next: AdminConnection): void {
    connectionState = next;
    for (const listener of [...listeners]) listener();
  }

  // Sequence rule of docs/realtime-protocol.md §11 (ADR-0002): an out-of-order message is discarded and a snapshot is requested.
  const sequence = createSequenceGuard(
    () => (connection?.send('room.snapshot.request', {}) ?? null) !== null,
  );

  const client = createExperienceClient({
    role: 'host',
    send: (type, payload) => connection?.send(type, payload) ?? null,
    ...(options.joinUrlFor ? { joinUrlFor: options.joinUrlFor } : {}),
  });

  function onMessage(message: ServerMessage): void {
    if (!sequence.accept(message)) return;
    client.receive(message);
  }

  function finish(reason: 'room-closed' | 'unavailable'): void {
    generation += 1;
    connection?.stop();
    connection = undefined;
    client.setConnection('reconnecting');
    update({ status: 'ended', reason });
  }

  function retryLater(): void {
    const delay = reconnectDelay(failures, DEFAULT_BACKOFF, random);
    failures += 1;
    client.setConnection('reconnecting');
    update({ status: 'reconnecting' });
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      void connect();
    }, delay);
  }

  async function connect(): Promise<void> {
    if (stopped) return;
    generation += 1;
    const mine = generation;
    update(everConnected ? { status: 'reconnecting' } : { status: 'connecting' });
    let credential: string;
    try {
      credential = await options.fetchCredential();
    } catch (error) {
      if (!isCurrent(mine)) return;
      if (options.isRetryable(error)) retryLater();
      else finish('unavailable');
      return;
    }
    if (!isCurrent(mine)) return;

    const opened = createRealtimeConnection({
      url: options.url,
      credential,
      ...(options.createSocket ? { createSocket: options.createSocket } : {}),
      random,
      onMessage: (message) => {
        if (mine === generation) onMessage(message);
      },
      onStateChange: (next) => {
        if (mine !== generation) return;
        switch (next.status) {
          case 'idle':
          case 'connecting':
            return;
          case 'connected':
            everConnected = true;
            failures = 0;
            refusals = 0;
            sequence.reset();
            client.setConnection('connected');
            update({ status: 'connected' });
            return;
          case 'reconnecting':
            // This connection's credential has already been used: instead of presenting it again, request
            // another. Deferred until after the client schedules its own attempt, which `stop` then cancels.
            queueMicrotask(() => {
              if (!isCurrent(mine)) return;
              generation += 1;
              opened.stop();
              if (connection === opened) connection = undefined;
              retryLater();
            });
            return;
          case 'ended': {
            const { end } = next;
            if (end.reason === 'stopped') return;
            if (end.reason === 'room-closed') {
              finish('room-closed');
              return;
            }
            const expired =
              end.reason === 'unauthenticated' ||
              (end.reason === 'rejected' && end.code === 'UNAUTHENTICATED');
            refusals += 1;
            if (expired && refusals < MAX_REFUSALS) {
              // Credential expired on the way: a new one usually suffices.
              generation += 1;
              if (connection === opened) connection = undefined;
              retryLater();
            } else finish('unavailable');
            return;
          }
        }
      },
    });
    connection = opened;
    opened.start();
  }

  return {
    client,
    getConnection: () => connectionState,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start: () => {
      void connect();
    },
    stop: () => {
      stopped = true;
      generation += 1;
      clearTimeout(retryTimer);
      connection?.stop();
      connection = undefined;
      client.dispose();
      listeners.clear();
    },
  };
}
