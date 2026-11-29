import {
  CLOSE_CODES,
  PROTOCOL_VERSION,
  RETRYABLE_ERROR_CODES,
  parseServerMessage,
  type ClientMessageOf,
  type ClientMessageType,
  type ErrorCode,
  type ServerMessage,
  type ServerMessageOf,
} from '@vuoo/contracts';

import {
  DEFAULT_BACKOFF,
  assertBackoffOptions,
  reconnectDelay,
  type BackoffOptions,
} from './backoff.js';
import { createMessageId as defaultMessageId } from './message-id.js';

/**
 * Realtime connection of the web apps (docs/realtime-protocol.md §6 and §12; docs/stack.md §10.2): opens the WebSocket, authenticates with the
 * session credential as the first message and, if the connection drops, reconnects on its own with exponential
 * backoff and jitter (ADR-0002). The credential goes only in the payload, never in the URL (invariant 6).
 *
 * The server decides whether it is still possible to come back: the 60 s window is not counted here. The connection
 * gives up when the server refuses the credential (`connection.rejected` with a non-retryable code, such as
 * `SESSION_EXPIRED`) or closes with a final code (room closed, connection replaced, leave).
 */

/** What the client uses from the socket; the browser `WebSocket` and Node.js `ws` both satisfy it. */
export interface RealtimeSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

/** Events the socket forwards to the client. The error is not included: `close` comes right after. */
export interface RealtimeSocketHandlers {
  open(): void;
  message(data: unknown): void;
  close(code: number): void;
}

/** Opens a socket and wires its events to the `handlers`. May throw (invalid address, offline). */
export type RealtimeSocketFactory = (
  url: string,
  handlers: RealtimeSocketHandlers,
) => RealtimeSocket;

/** Default factory: the browser `WebSocket`. */
export const browserSocket: RealtimeSocketFactory = (url, handlers) => {
  const socket = new WebSocket(url);
  socket.onopen = () => {
    handlers.open();
  };
  socket.onmessage = (event) => {
    handlers.message(event.data);
  };
  socket.onclose = (event) => {
    handlers.close(event.code);
  };
  return socket;
};

export type RoomClosedReason = ServerMessageOf<'room.closed'>['payload']['reason'];

/** Why the connection stopped trying. */
export type RealtimeConnectionEnd =
  | { reason: 'stopped' }
  /** Credential refused by the server (e.g. `SESSION_EXPIRED`, `UNAUTHENTICATED`). */
  | { reason: 'rejected'; code: ErrorCode }
  /** Room session closed or restarted (`4000`). */
  | { reason: 'room-closed'; roomClosed: RoomClosedReason | null }
  /** Another connection took over the same credential (`4001`). */
  | { reason: 'replaced' }
  /** The participant left (`4002`). */
  | { reason: 'left' }
  /** Handshake or credential refused without a readable `connection.rejected` (`4400`, `4401`). */
  | { reason: 'unauthenticated' };

export type RealtimeConnectionState =
  | { status: 'idle' }
  /** `attempt`: how many attempts in a row have already failed (0 on the first connection). */
  | { status: 'connecting'; attempt: number }
  | { status: 'connected'; resumed: boolean }
  | { status: 'reconnecting'; attempt: number; delayMs: number }
  | { status: 'ended'; end: RealtimeConnectionEnd };

type SendableType = Exclude<ClientMessageType, 'connection.authenticate'>;

export interface RealtimeConnectionOptions {
  /** WebSocket address (`wss://.../realtime`), without the credential. */
  url: string;
  credential: string;
  /** Valid server messages, in arrival order; invalid ones are discarded. */
  onMessage?: (message: ServerMessage) => void;
  onStateChange?: (state: RealtimeConnectionState) => void;
  /** Default: {@link browserSocket}. */
  createSocket?: RealtimeSocketFactory;
  backoff?: BackoffOptions;
  /** Jitter source, in [0, 1). Default: `Math.random`. */
  random?: () => number;
  /** Default: UUID v4 from `createMessageId`, which also works outside a secure context. */
  createMessageId?: () => string;
}

export interface RealtimeConnection {
  readonly state: RealtimeConnectionState;
  /** Opens the connection. No effect if it is already active or ended. */
  start(): void;
  /** Closes the connection and cancels the scheduled reconnection; no further attempts. */
  stop(): void;
  /**
   * Called when the page comes back to the foreground or the network returns (mobile, docs/stack.md §10.3): if the connection
   * is waiting for the backoff, it tries now instead of waiting for the wait to end. No effect in other states.
   */
  resume(): void;
  /**
   * Sends an already authenticated command. Returns the `messageId` (to correlate the ACK) or `null` if the
   * connection is not `connected`; resending after reconnecting is up to the caller, with the same `messageId`.
   */
  send<T extends SendableType>(
    type: T,
    payload: ClientMessageOf<T>['payload'],
    messageId?: string,
  ): string | null;
}

/** Close codes after which reconnecting is pointless; `4000` is handled separately. */
const FINAL_CLOSE_CODES: ReadonlyMap<number, 'replaced' | 'left' | 'unauthenticated'> = new Map([
  [CLOSE_CODES.REPLACED, 'replaced'],
  [CLOSE_CODES.LEFT, 'left'],
  [CLOSE_CODES.INVALID_HANDSHAKE, 'unauthenticated'],
  [CLOSE_CODES.UNAUTHENTICATED, 'unauthenticated'],
]);

export function createRealtimeConnection(options: RealtimeConnectionOptions): RealtimeConnection {
  const backoff = options.backoff ?? DEFAULT_BACKOFF;
  assertBackoffOptions(backoff);
  const createSocket = options.createSocket ?? browserSocket;
  const random = options.random ?? Math.random;
  const createMessageId = options.createMessageId ?? (() => defaultMessageId());

  let state: RealtimeConnectionState = { status: 'idle' };
  let socket: RealtimeSocket | null = null;
  /** Identifies the current attempt; `null` when there is no live socket. */
  let attempt: object | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Attempts in a row without `connection.accepted`. */
  let failures = 0;
  /** What the current connection has already said about its own end, before the `close`. */
  let rejection: ErrorCode | null = null;
  let roomClosed: RoomClosedReason | null = null;

  function setState(next: RealtimeConnectionState): void {
    state = next;
    options.onStateChange?.(next);
  }

  function end(result: RealtimeConnectionEnd): void {
    if (retryTimer !== null) clearTimeout(retryTimer);
    retryTimer = null;
    const current = socket;
    socket = null;
    attempt = null;
    setState({ status: 'ended', end: result });
    current?.close(1000, 'client stop');
  }

  function connect(): void {
    retryTimer = null;
    rejection = null;
    roomClosed = null;
    setState({ status: 'connecting', attempt: failures });
    // Events from a socket that is no longer the current one (closed by `stop`, for example) are ignored.
    const token = {};
    attempt = token;
    let opened: RealtimeSocket | null = null;
    try {
      opened = createSocket(options.url, {
        open: () => {
          if (attempt !== token || opened === null) return;
          write(
            opened,
            'connection.authenticate',
            { credential: options.credential },
            createMessageId(),
          );
        },
        message: (data) => {
          if (attempt === token) receive(data);
        },
        close: (code) => {
          if (attempt !== token) return;
          attempt = null;
          socket = null;
          closed(code);
        },
      });
    } catch {
      if (attempt === token) {
        attempt = null;
        scheduleRetry();
      }
      return;
    }
    if (attempt === token) socket = opened;
  }

  function receive(data: unknown): void {
    if (typeof data !== 'string') return;
    let decoded: unknown;
    try {
      decoded = JSON.parse(data);
    } catch {
      return;
    }
    const parsed = parseServerMessage(decoded);
    if (!parsed.ok) return;
    const message = parsed.message;
    if (message.type === 'connection.accepted') {
      failures = 0;
      setState({ status: 'connected', resumed: message.payload.resumed });
    } else if (message.type === 'connection.rejected') {
      rejection = message.payload.code;
    } else if (message.type === 'room.closed') {
      roomClosed = message.payload.reason;
    }
    options.onMessage?.(message);
  }

  function closed(code: number): void {
    if (rejection !== null) {
      if (RETRYABLE_ERROR_CODES.has(rejection)) scheduleRetry();
      else end({ reason: 'rejected', code: rejection });
      return;
    }
    if (code === CLOSE_CODES.ROOM_CLOSED) {
      end({ reason: 'room-closed', roomClosed });
      return;
    }
    const final = FINAL_CLOSE_CODES.get(code);
    if (final !== undefined) end({ reason: final });
    else scheduleRetry();
  }

  function scheduleRetry(): void {
    const delayMs = reconnectDelay(failures, backoff, random);
    failures += 1;
    setState({ status: 'reconnecting', attempt: failures, delayMs });
    retryTimer = setTimeout(connect, delayMs);
  }

  function write(
    target: RealtimeSocket,
    type: ClientMessageType,
    payload: unknown,
    messageId: string,
  ): void {
    target.send(
      JSON.stringify({
        protocolVersion: PROTOCOL_VERSION,
        messageId,
        type,
        sentAt: new Date().toISOString(),
        payload,
      }),
    );
  }

  return {
    get state() {
      return state;
    },
    start() {
      if (state.status !== 'idle') return;
      connect();
    },
    stop() {
      if (state.status === 'ended') return;
      end({ reason: 'stopped' });
    },
    resume() {
      if (state.status !== 'reconnecting') return;
      if (retryTimer !== null) clearTimeout(retryTimer);
      connect();
    },
    send(type, payload, messageId = createMessageId()) {
      if (state.status !== 'connected' || socket === null) return null;
      write(socket, type, payload, messageId);
      return messageId;
    },
  };
}
