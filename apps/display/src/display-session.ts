import type { Locale, RoomStatus, ServerMessage } from '@vuoo/contracts';
import { createExperienceClient, type ExperienceClient } from '@vuoo/experience-sdk/client';
import {
  createRealtimeConnection,
  createSequenceGuard,
  type RealtimeConnectionEnd,
  type RealtimeSocketFactory,
} from '@vuoo/realtime-client';

import { joinUrlFor } from './web-origin.js';

// Display session: connects the realtime connection to the SDK experience client and keeps what
// the shell shows beyond the experience: room identification and state, and connection status. The
// Display only reads (docs/realtime-protocol.md §6.2): everything comes from the server, nothing is computed here.

export interface DisplayRoomInfo {
  status: RoomStatus;
  /** Room locale (ADR-0011): the Display renders in it whatever the screen's language is. `null` if the server sent none. */
  locale: Locale | null;
  name: string | null;
  maxParticipants: number | null;
  /** Public code for the join QR Code; not a credential (ADR-0006). */
  publicCode: string | null;
}

export type DisplayConnection =
  | { status: 'connecting' }
  | { status: 'connected' }
  /** Temporary drop: the screen keeps the last state and tries to recover on its own. */
  | { status: 'reconnecting' }
  | { status: 'ended'; end: RealtimeConnectionEnd };

export interface DisplayShellState {
  connection: DisplayConnection;
  /** `null` until the first `room.snapshot`. */
  room: DisplayRoomInfo | null;
}

export const INITIAL_SHELL_STATE: DisplayShellState = {
  connection: { status: 'connecting' },
  room: null,
};

/** Applies to the shell state the messages that change the room; the others go straight to the client. */
export function reduceRoom(
  room: DisplayRoomInfo | null,
  message: ServerMessage,
): DisplayRoomInfo | null {
  if (message.type === 'room.snapshot') {
    const info = message.payload.room;
    return {
      status: info.status,
      locale: info.locale ?? null,
      name: info.name ?? null,
      maxParticipants: info.maxParticipants ?? null,
      publicCode: info.publicCode ?? null,
    };
  }
  if (message.type === 'room.status.changed') {
    return room ? { ...room, status: message.payload.status } : room;
  }
  return room;
}

export interface DisplaySessionOptions {
  /** WebSocket address, without credential. */
  url: string;
  credential: string;
  /** Default: the browser's `WebSocket`. */
  createSocket?: RealtimeSocketFactory;
  random?: () => number;
}

export interface DisplaySession {
  readonly client: ExperienceClient;
  getState: () => DisplayShellState;
  subscribe: (listener: () => void) => () => void;
  start(): void;
  /** Closes the connection and releases the client; the session is not reused. */
  stop(): void;
}

export function createDisplaySession(options: DisplaySessionOptions): DisplaySession {
  let state = INITIAL_SHELL_STATE;
  const listeners = new Set<() => void>();
  // Sequence rule of docs/realtime-protocol.md §11 (ADR-0002): an out-of-order message is discarded and a snapshot is requested.
  const sequence = createSequenceGuard(() => connection.send('room.snapshot.request', {}) !== null);
  let everConnected = false;

  function update(next: Partial<DisplayShellState>): void {
    state = { ...state, ...next };
    for (const listener of [...listeners]) listener();
  }

  const client = createExperienceClient({
    role: 'display',
    send: (type, payload) => connection.send(type, payload),
    // The experience places the join QR Code on its own screen (SDK 1.2).
    joinUrlFor,
  });

  function onMessage(message: ServerMessage): void {
    if (!sequence.accept(message)) return;
    const room = reduceRoom(state.room, message);
    if (room !== state.room) update({ room });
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
          // After the first connection, new attempts are the same drop: no waiting screen.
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
    stop: () => {
      connection.stop();
      client.dispose();
      listeners.clear();
    },
  };
}
