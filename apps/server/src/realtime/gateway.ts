import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';

import { WebSocket, WebSocketServer, type RawData } from 'ws';

import {
  CLOSE_CODES,
  DEFAULT_ERROR_MESSAGES,
  PROTOCOL_VERSION,
  RETRYABLE_ERROR_CODES,
  correlationIdOf,
  parseClientMessage,
  type ErrorCode,
  type ServerMessageOf,
  type ServerMessageType,
} from '@vuoo/contracts';
import type { RoomSessionId } from '@vuoo/domain';
import {
  LiveRoom,
  type ConnectionIdentity,
  type LiveRoomOptions,
  type Outbox,
  type PresenceRecorder,
  type Scheduler,
} from '@vuoo/multiplayer-core';

import { SlidingWindowLimiter } from '../http/sliding-window-limiter.js';
import type { CredentialResolver } from './credentials.js';
import { TokenBucket } from './rate-limit.js';

export const REALTIME_PATH = '/realtime';

export interface RealtimeOptions {
  authTimeoutMs: number;
  heartbeatIntervalMs: number;
  heartbeatTimeoutMs: number;
  resumeWindowMs: number;
  dedupWindowMs: number;
  /** Cap on memorized responses for deduplication, per room (memory defense). */
  dedupMaxEntries: number;
  rateLimitPerSecond: number;
  rateLimitBurst: number;
  maxMessageBytes: number;
  maxBufferedBytes: number;
  /** Authentications refused for an unknown credential, per IP per minute (QA-X05). */
  authFailuresPerMinute: number;
  /**
   * Browser origins accepted on the upgrade (docs/realtime-protocol.md §15). Without an `Origin` header (a client that is not
   * a browser) the connection proceeds to authentication, which is the real barrier.
   */
  allowedOrigins: readonly string[];
  /** Behind the reverse proxy, which overwrites `X-Forwarded-For` with the peer address (ADR-0013). */
  trustProxy?: boolean;
}

/** The proxy sets a single address in `X-Forwarded-For`; without a trusted proxy the header is ignored. */
function clientAddress(request: IncomingMessage, trustProxy: boolean): string {
  const forwarded = request.headers['x-forwarded-for'];
  if (trustProxy && typeof forwarded === 'string' && forwarded.trim() !== '') {
    return forwarded.split(',')[0]?.trim() ?? 'unknown';
  }
  return request.socket.remoteAddress ?? 'unknown';
}

export interface GatewayPresence extends PresenceRecorder {
  /** Writes still in progress for the session; `undefined` when there are none. */
  pendingFor?(roomSessionId: RoomSessionId): Promise<void> | undefined;
}

/**
 * Experiences of the sessions: ports that each LiveRoom receives and DISPOSEs when the session
 * ends. Implemented by `createExperienceSessions` (`../runtime/sessions.ts`).
 */
export interface GatewayExperiences {
  portsFor(
    roomSessionId: RoomSessionId,
  ): Pick<LiveRoomOptions, 'commands' | 'experience' | 'experiencePresence'>;
  dispose(roomSessionId: RoomSessionId): Promise<void>;
  disposeAll(): Promise<void>;
}

/** Subset of the Fastify logger (pino) used by the gateway. */
export interface GatewayLogger {
  info(object: object, message: string): void;
  warn(object: object, message: string): void;
  error(object: object, message: string): void;
}

interface Connection {
  id: string;
  socket: WebSocket;
  /** Address of the TCP peer; behind a reverse proxy it is the proxy's. */
  ip: string;
  state: 'awaiting-auth' | 'authenticating' | 'ready';
  /** Set by the server from the credential; never changes after attach. */
  identity: ConnectionIdentity | undefined;
  room: LiveRoom | undefined;
  lastPongAt: number;
  /** From the connection until authentication; afterwards, the participant's or administrator's in the room. */
  bucket: TokenBucket;
  authTimer: NodeJS.Timeout | undefined;
}

export const nodeScheduler: Scheduler = {
  schedule(delayMs, fn) {
    const timer = setTimeout(fn, delayMs);
    timer.unref();
    return () => {
      clearTimeout(timer);
    };
  },
  now: () => Date.now(),
};

/**
 * WebSocket gateway (docs/stack.md §7): HTTP upgrade at /realtime, authentication by the first message,
 * heartbeat, size and rate limits, and forwarding to the connection's LiveRoom.
 * Integrates with the Fastify HTTP server through the `upgrade` event.
 */
export function createRealtimeGateway(deps: {
  server: Server;
  resolver: CredentialResolver;
  options: RealtimeOptions;
  logger: GatewayLogger;
  scheduler?: Scheduler;
  /**
   * Records the first connection (CONNECTED) and the explicit exit (LEFT, with the credential revoked) in the
   * database; handles its own failures, without blocking the room.
   */
  presence?: GatewayPresence;
  /** Experience of each session: commands, snapshot and presence notices. */
  experiences?: GatewayExperiences;
}) {
  const { server, resolver, options, logger } = deps;
  const scheduler = deps.scheduler ?? nodeScheduler;
  const connections = new Map<string, Connection>();
  const rooms = new Map<RoomSessionId, LiveRoom>();
  /** Sessions ended in this process: they never get a LiveRoom again, even with an old credential (isolation). */
  const closedSessions = new Set<RoomSessionId>();
  const wss = new WebSocketServer({ noServer: true, maxPayload: options.maxMessageBytes });
  const authFailures = new SlidingWindowLimiter(options.authFailuresPerMinute, 60_000);
  /**
   * Authentications in progress per IP. They count as possible failures: a burst of connections in
   * parallel does not reach the database with more attempts than the limit (docs/realtime-protocol.md §6.4, QA-X05).
   */
  const authsInFlight = new Map<string, number>();
  const authWaiters = new Map<string, (() => void)[]>();
  /** Buckets per identity: a reconnection or replacement inherits the limit instead of resetting it (QA-X02). */
  const buckets = new Map<string, TokenBucket>();

  const outbox: Outbox = {
    send(connectionId, data) {
      const connection = connections.get(connectionId);
      if (!connection || connection.socket.readyState !== WebSocket.OPEN) return;
      if (connection.socket.bufferedAmount > options.maxBufferedBytes) {
        // A client that does not consume the messages is disconnected instead of accumulating memory (docs/stack.md §7).
        logger.warn({ connectionId }, 'slow connection closed');
        connection.socket.close(CLOSE_CODES.SLOW_CONSUMER, 'slow consumer');
        return;
      }
      connection.socket.send(data);
    },
    close(connectionId, code, reason) {
      connections.get(connectionId)?.socket.close(code, reason);
    },
  };

  /** LiveRoom of the session; created with the context read by the server together with the credential. */
  function roomFor(identity: ConnectionIdentity): LiveRoom | undefined {
    const { roomSessionId } = identity;
    if (closedSessions.has(roomSessionId)) return undefined;
    const existing = rooms.get(roomSessionId);
    if (existing) return existing;
    const room: LiveRoom = new LiveRoom({
      roomSessionId,
      room: identity.room,
      outbox,
      scheduler,
      generateId: randomUUID,
      resumeWindowMs: options.resumeWindowMs,
      dedupWindowMs: options.dedupWindowMs,
      dedupMaxEntries: options.dedupMaxEntries,
      onError: (error) => {
        logger.error({ err: error, roomSessionId }, 'failed to process command');
      },
      ...(deps.presence ? { presence: deps.presence } : {}),
      ...deps.experiences?.portsFor(roomSessionId),
      // Without connections or a participant in the resume window, the room leaves memory; the next
      // valid connection creates another one from the database.
      onIdle: () => {
        removeIfIdle(room);
      },
    });
    rooms.set(roomSessionId, room);
    return room;
  }

  function removeIfIdle(room: LiveRoom): void {
    if (!room.isIdle || rooms.get(room.roomSessionId) !== room) return;
    // With an exit not yet recorded, the database still accepts the credential of whoever left: the room
    // stays in memory (which refuses LEFT) until the recording finishes.
    const pending = deps.presence?.pendingFor?.(room.roomSessionId);
    if (pending) {
      void pending.then(() => {
        removeIfIdle(room);
      });
      return;
    }
    rooms.delete(room.roomSessionId);
  }

  /** Key of the shared bucket; the Display keeps the connection's (it sends no command with effect). */
  function bucketKey(identity: ConnectionIdentity): string | undefined {
    if (identity.clientType === 'CONTROLLER' && identity.participant)
      return `participant:${identity.participant.participantId}`;
    if (identity.clientType === 'HOST' && identity.hostUserId)
      return `host:${identity.hostUserId}:${identity.roomSessionId}`;
    return undefined;
  }

  /** Swaps the connection's bucket for the identity's; the first to arrive inherits the connection's consumption. */
  function adoptBucket(connection: Connection, identity: ConnectionIdentity): void {
    const key = bucketKey(identity);
    if (!key) return;
    const shared = buckets.get(key);
    if (shared) connection.bucket = shared;
    else buckets.set(key, connection.bucket);
  }

  /** Discards full buckets without a connection: a new one would start the same way (memory defense). */
  function pruneBuckets(now: number): void {
    const inUse = new Set<TokenBucket>();
    for (const connection of connections.values()) inUse.add(connection.bucket);
    for (const [key, bucket] of buckets) {
      if (!inUse.has(bucket) && bucket.isFull(now)) buckets.delete(key);
    }
  }

  function message<T extends ServerMessageType>(
    type: T,
    payload: ServerMessageOf<T>['payload'],
  ): string {
    return JSON.stringify({
      protocolVersion: PROTOCOL_VERSION,
      messageId: randomUUID(),
      type,
      serverTime: new Date(scheduler.now()).toISOString(),
      payload,
    });
  }

  function sendError(connection: Connection, correlationId: string | null, code: ErrorCode): void {
    outbox.send(
      connection.id,
      message('protocol.error', {
        correlationId,
        code,
        message: DEFAULT_ERROR_MESSAGES[code],
        retryable: RETRYABLE_ERROR_CODES.has(code),
      }),
    );
  }

  function reject(connection: Connection, code: ErrorCode, closeCode: number): void {
    outbox.send(
      connection.id,
      message('connection.rejected', { code, message: DEFAULT_ERROR_MESSAGES[code] }),
    );
    connection.socket.close(closeCode, code.toLowerCase());
  }

  /**
   * Reserves an authentication slot for the IP. With the failures recorded at the limit, it refuses; with the
   * slot occupied only by attempts in progress, it waits for one of them to finish (valid credentials of
   * the same NAT are not refused, only queued).
   */
  async function reserveAuth(ip: string): Promise<boolean> {
    for (;;) {
      const now = scheduler.now();
      if (!authFailures.check(ip, now).allowed) return false;
      const inFlight = authsInFlight.get(ip) ?? 0;
      if (authFailures.check(ip, now, inFlight).allowed) {
        authsInFlight.set(ip, inFlight + 1);
        return true;
      }
      await new Promise<void>((resolve) => {
        authWaiters.set(ip, [...(authWaiters.get(ip) ?? []), resolve]);
      });
    }
  }

  function isOpen(connection: Connection): boolean {
    return connection.socket.readyState === WebSocket.OPEN;
  }

  function releaseAuth(ip: string): void {
    const inFlight = (authsInFlight.get(ip) ?? 1) - 1;
    if (inFlight > 0) authsInFlight.set(ip, inFlight);
    else authsInFlight.delete(ip);
    const waiters = authWaiters.get(ip);
    authWaiters.delete(ip);
    // Everyone re-evaluates: the newly recorded failure may have exhausted the limit.
    for (const wake of waiters ?? []) wake();
  }

  async function authenticate(connection: Connection, credential: string): Promise<void> {
    connection.state = 'authenticating';
    const reserved = await reserveAuth(connection.ip);
    if (!reserved) {
      clearTimeout(connection.authTimer);
      logger.warn({ connectionId: connection.id }, 'refused authentications limit reached');
      if (isOpen(connection)) reject(connection, 'RATE_LIMITED', CLOSE_CODES.UNAUTHENTICATED);
      return;
    }
    // Closed while waiting its turn: does not query the database.
    if (!isOpen(connection)) {
      releaseAuth(connection.ip);
      return;
    }
    // Resolver failure (e.g. database down) is not a refused credential: it does not count toward the per-IP limit and
    // receives INTERNAL_ERROR, so the client retries without discarding the credential.
    const result = await resolver.resolve(credential).catch((error: unknown) => {
      logger.error({ err: error, connectionId: connection.id }, 'failed to resolve credential');
      return { ok: false, code: 'INTERNAL_ERROR' } as const;
    });
    clearTimeout(connection.authTimer);
    if (!result.ok && result.code === 'UNAUTHENTICATED') {
      authFailures.hit(connection.ip, scheduler.now());
    }
    releaseAuth(connection.ip);
    if (connection.socket.readyState !== WebSocket.OPEN) return;
    if (!result.ok) {
      reject(connection, result.code, CLOSE_CODES.UNAUTHENTICATED);
      return;
    }

    const room = roomFor(result.identity);
    if (!room) {
      reject(connection, 'ROOM_NOT_OPEN', CLOSE_CODES.UNAUTHENTICATED);
      return;
    }
    // `ready` before the attach: the commands arriving now enter the room's queue after the
    // attach, so they only run after accepted and snapshot.
    connection.identity = result.identity;
    connection.room = room;
    connection.state = 'ready';
    adoptBucket(connection, result.identity);
    const attached = await room.attach(connection.id, result.identity);
    if (!attached.ok) {
      connection.identity = undefined;
      connection.room = undefined;
      connection.state = 'authenticating';
      removeIfIdle(room);
      reject(connection, attached.code, CLOSE_CODES.UNAUTHENTICATED);
      return;
    }
    logger.info(
      {
        connectionId: connection.id,
        roomSessionId: room.roomSessionId,
        clientType: result.identity.clientType,
        participantId: result.identity.participant?.participantId,
      },
      'authenticated connection',
    );
  }

  function onMessage(connection: Connection, data: RawData, isBinary: boolean): void {
    // The JSON is decoded before the limit (the frame is already limited to maxPayload) only so that the
    // RATE_LIMITED of a readable command carries the correlationId.
    let decoded: unknown;
    let readable = true;
    try {
      if (isBinary) throw new Error('binary');
      decoded = JSON.parse(rawToString(data));
    } catch {
      readable = false;
    }

    if (!connection.bucket.take(scheduler.now())) {
      sendError(connection, readable ? correlationIdOf(decoded) : null, 'RATE_LIMITED');
      return;
    }

    if (!readable) {
      if (connection.state === 'awaiting-auth') {
        reject(connection, 'INVALID_MESSAGE', CLOSE_CODES.INVALID_HANDSHAKE);
        return;
      }
      sendError(connection, null, 'INVALID_MESSAGE');
      return;
    }

    const parsed = parseClientMessage(decoded);
    if (connection.state === 'awaiting-auth') {
      if (!parsed.ok) {
        reject(connection, parsed.code, CLOSE_CODES.INVALID_HANDSHAKE);
        return;
      }
      if (parsed.message.type !== 'connection.authenticate') {
        reject(connection, 'UNAUTHENTICATED', CLOSE_CODES.INVALID_HANDSHAKE);
        return;
      }
      void authenticate(connection, parsed.message.payload.credential);
      return;
    }
    if (!parsed.ok) {
      sendError(connection, parsed.correlationId, parsed.code);
      return;
    }
    if (connection.state === 'authenticating' || !connection.room) {
      sendError(connection, parsed.message.messageId, 'UNAUTHENTICATED');
      return;
    }
    void connection.room.handle(connection.id, parsed.message);
  }

  wss.on('connection', (socket: WebSocket, request: IncomingMessage) => {
    const connection: Connection = {
      id: randomUUID(),
      socket,
      ip: clientAddress(request, options.trustProxy === true),
      state: 'awaiting-auth',
      identity: undefined,
      room: undefined,
      lastPongAt: scheduler.now(),
      bucket: new TokenBucket(options.rateLimitPerSecond, options.rateLimitBurst, scheduler.now()),
      authTimer: undefined,
    };
    connections.set(connection.id, connection);
    connection.authTimer = setTimeout(() => {
      if (connection.state === 'ready') return;
      socket.close(CLOSE_CODES.AUTHENTICATION_TIMEOUT, 'authentication timeout');
    }, options.authTimeoutMs);

    socket.on('pong', () => {
      connection.lastPongAt = scheduler.now();
    });
    socket.on('message', (data, isBinary) => {
      onMessage(connection, data, isBinary);
    });
    socket.on('error', (error) => {
      logger.warn({ err: error, connectionId: connection.id }, 'connection error');
    });
    socket.on('close', () => {
      clearTimeout(connection.authTimer);
      connections.delete(connection.id);
      void connection.room?.detach(connection.id);
    });
  });

  function onUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    if (pathname !== REALTIME_PATH) {
      socket.destroy();
      return;
    }
    // A page from another origin does not open realtime through the browser of whoever visits it (docs/realtime-protocol.md §15).
    // The log carries only the origin: the upgrade URL never carries a credential, but it is not logged either.
    const origin = request.headers.origin;
    if (origin !== undefined && !options.allowedOrigins.includes(origin)) {
      logger.warn({ origin: origin.slice(0, 200) }, 'origin refused in realtime');
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => wss.emit('connection', ws, request));
  }
  server.on('upgrade', onUpgrade);

  // Heartbeat (ADR-0009): ping every interval; without a pong within the deadline, the connection is dropped.
  const heartbeat = setInterval(() => {
    const now = scheduler.now();
    for (const connection of connections.values()) {
      if (now - connection.lastPongAt > options.heartbeatTimeoutMs) {
        logger.info({ connectionId: connection.id }, 'heartbeat expired');
        connection.socket.terminate();
      } else if (connection.socket.readyState === WebSocket.OPEN) {
        connection.socket.ping();
      }
    }
    pruneBuckets(now);
  }, options.heartbeatIntervalMs);
  heartbeat.unref();

  /** DISPOSE of the session's experience; the failure is logged and does not prevent the closing. */
  function disposeExperience(roomSessionId: RoomSessionId): Promise<void> {
    return (deps.experiences?.dispose(roomSessionId) ?? Promise.resolve()).catch(
      (error: unknown) => {
        logger.error({ err: error, roomSessionId }, 'failed to dispose of the experience');
      },
    );
  }

  return {
    get connectionCount(): number {
      return connections.size;
    },
    get roomCount(): number {
      return [...rooms.values()].filter((room) => !room.isClosed).length;
    },
    /** Ends a room session (used by ending and restarting a room in). */
    closeRoom(
      roomSessionId: RoomSessionId,
      reason: 'closed' | 'restarted' | 'expired',
    ): Promise<void> {
      closedSessions.add(roomSessionId);
      const room = rooms.get(roomSessionId);
      rooms.delete(roomSessionId);
      // The room leaves the map immediately; the notice and the closing wait for the command in progress.
      // The experience is discarded afterwards: with the room closed, nothing it publishes goes out.
      const closing = room ? room.close(reason) : Promise.resolve();
      return closing.then(() => disposeExperience(roomSessionId));
    },
    /** LiveRoom of the session in memory, for the Runtime's exit; `undefined` without connections. */
    liveRoom(roomSessionId: RoomSessionId): LiveRoom | undefined {
      return rooms.get(roomSessionId);
    },
    /** Graceful shutdown: notifies the rooms and closes the connections before the process exits (docs/stack.md §7). */
    async close(): Promise<void> {
      clearInterval(heartbeat);
      server.off('upgrade', onUpgrade);
      const closing = [...rooms.values()].map((room) => room.close('shutdown'));
      rooms.clear();
      await Promise.all(closing);
      await deps.experiences?.disposeAll();
      for (const connection of connections.values()) {
        connection.socket.close(CLOSE_CODES.SERVER_SHUTDOWN, 'shutdown');
      }
      await new Promise<void>((resolve) => {
        wss.close(() => {
          resolve();
        });
      });
    },
  };
}

export type RealtimeGateway = ReturnType<typeof createRealtimeGateway>;

/** UTF-8 text of a frame received by `ws`. */
export function rawToString(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  return data.toString('utf8');
}
