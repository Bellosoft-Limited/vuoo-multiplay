import type { Locale, RoomStatus, ServerMessage } from '@vuoo/contracts';
import { createExperienceClient, type ExperienceClient } from '@vuoo/experience-sdk/client';
import {
  createRealtimeConnection,
  createSequenceGuard,
  type RealtimeConnectionEnd,
  type RealtimeSocketFactory,
} from '@vuoo/realtime-client';

// Controller session: connects the realtime connection to the SDK experience client and keeps
// only what the shell needs outside the experience: connection status and room state. The server
// decides everything; the shell computes nothing (invariant 1).

export type ControllerConnection =
  | { status: 'connecting' }
  | { status: 'connected' }
  /** Temporary drop: the screen keeps the last state and tries to recover on its own. */
  | { status: 'reconnecting' }
  | { status: 'ended'; end: RealtimeConnectionEnd };

export interface ControllerShellState {
  connection: ControllerConnection;
  /** `null` until the first `room.snapshot`. */
  roomStatus: RoomStatus | null;
  /**
   * Room locale (ADR-0011): the shell renders in it whatever the phone language is. Known from the join response
   * before the connection opens, then confirmed by every `room.snapshot`; `null` only if neither gave one.
   */
  locale: Locale | null;
}

export const INITIAL_SHELL_STATE: ControllerShellState = {
  connection: { status: 'connecting' },
  roomStatus: null,
  locale: null,
};

/** The room locale carried by the message, or the current one. */
export function reduceLocale(current: Locale | null, message: ServerMessage): Locale | null {
  return message.type === 'room.snapshot' ? (message.payload.room.locale ?? current) : current;
}

/** Applies to the shell state the messages that change the room state. */
export function reduceRoomStatus(
  current: RoomStatus | null,
  message: ServerMessage,
): RoomStatus | null {
  if (message.type === 'room.snapshot') return message.payload.room.status;
  if (message.type === 'room.status.changed') return message.payload.status;
  return current;
}

export interface ControllerSessionOptions {
  /** WebSocket address, without credential. */
  url: string;
  credential: string;
  /** Room locale from the join response, so the shell has it before the first snapshot. */
  locale?: Locale;
  /** Default: the browser's `WebSocket`. */
  createSocket?: RealtimeSocketFactory;
  random?: () => number;
}

export interface ControllerSession {
  readonly client: ExperienceClient;
  getState: () => ControllerShellState;
  subscribe: (listener: () => void) => () => void;
  start(): void;
  /** The page came back to the foreground or the network came back: reconnects now, without waiting for the backoff. */
  resume(): void;
  /** Closes the connection and releases the client; the session is not reused. */
  stop(): void;
}

export function createControllerSession(options: ControllerSessionOptions): ControllerSession {
  let state: ControllerShellState = { ...INITIAL_SHELL_STATE, locale: options.locale ?? null };
  const listeners = new Set<() => void>();
  // Sequence rule of docs/realtime-protocol.md §11 (ADR-0002). The Controller does not receive presence events, so it sees
  // gaps; only a repeated or lower sequence indicates stale state.
  const sequence = createSequenceGuard(() => connection.send('room.snapshot.request', {}) !== null);
  let everConnected = false;

  function update(next: Partial<ControllerShellState>): void {
    state = { ...state, ...next };
    for (const listener of [...listeners]) listener();
  }

  const client = createExperienceClient({
    role: 'controller',
    send: (type, payload) => connection.send(type, payload),
    ...(options.locale ? { locale: options.locale } : {}),
  });

  function onMessage(message: ServerMessage): void {
    if (!sequence.accept(message)) return;
    const roomStatus = reduceRoomStatus(state.roomStatus, message);
    if (roomStatus !== state.roomStatus) update({ roomStatus });
    const locale = reduceLocale(state.locale, message);
    if (locale !== state.locale) update({ locale });
    client.receive(message);
  }

  const connection = createRealtimeConnection({
    url: options.url,
    credential: options.credential,
    ...(options.createSocket ? { createSocket: options.createSocket } : {}),
    ...(options.random ? { random: options.random } : {}),
    onMessage,
    onStateChange: (next) => {
      switch (next.status) {
        case 'idle':
          return;
        case 'connecting':
          // After the first connection, new attempts are the same drop: the notice does not flicker.
          if (everConnected || next.attempt > 0) update({ connection: { status: 'reconnecting' } });
          else update({ connection: { status: 'connecting' } });
          return;
        case 'connected':
          everConnected = true;
          sequence.reset();
          client.setConnection('connected');
          update({ connection: { status: 'connected' } });
          return;
        case 'reconnecting':
          client.setConnection('reconnecting');
          update({ connection: { status: 'reconnecting' } });
          return;
        case 'ended':
          client.setConnection('reconnecting');
          update({ connection: { status: 'ended', end: next.end } });
          return;
      }
    },
  });

  return {
    client,
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start: () => {
      connection.start();
    },
    resume: () => {
      connection.resume();
    },
    stop: () => {
      connection.stop();
      client.dispose();
      listeners.clear();
    },
  };
}
