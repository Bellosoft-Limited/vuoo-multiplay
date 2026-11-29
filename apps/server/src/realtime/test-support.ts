// Support for realtime tests: starts the server in process, on a random port (docs/stack.md §12).
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';

import { WebSocket } from 'ws';

import { parseServerMessage, type ClientMessage, type ServerMessage } from '@vuoo/contracts';
import type { UserId, ParticipantId, RoomId, RoomSessionId } from '@vuoo/domain';
import type { ConnectionIdentity, RoomContext } from '@vuoo/multiplayer-core';

import { buildApp, type AppDependencies } from '../app.js';
import { testAppDependencies } from '../application/test-support.js';
import { InMemoryCredentialStore, type CredentialResolver } from './credentials.js';
import {
  REALTIME_PATH,
  createRealtimeGateway,
  rawToString,
  type RealtimeOptions,
} from './gateway.js';

export const DEFAULT_TEST_OPTIONS: RealtimeOptions = {
  authTimeoutMs: 5_000,
  heartbeatIntervalMs: 15_000,
  heartbeatTimeoutMs: 30_000,
  resumeWindowMs: 60_000,
  dedupWindowMs: 60_000,
  dedupMaxEntries: 20_000,
  rateLimitPerSecond: 10,
  rateLimitBurst: 20,
  maxMessageBytes: 16 * 1024,
  maxBufferedBytes: 1024 * 1024,
  authFailuresPerMinute: 100,
  allowedOrigins: ['http://localhost:5175'],
};

const silentLogger = { info: () => {}, warn: () => {}, error: () => {} };

/**
 * `resolver` replaces the in-memory store, to test real resolvers (e.g. Display);
 * `appDependencies` wires the HTTP routes to the same stores (joining, Admin credential).
 */
export async function startTestServer(
  overrides: Partial<RealtimeOptions> = {},
  resolver?: CredentialResolver,
  hooks: Pick<Parameters<typeof createRealtimeGateway>[0], 'presence' | 'experiences'> = {},
  appDependencies: Partial<AppDependencies> = {},
) {
  const app = buildApp(testAppDependencies(appDependencies));
  const credentials = new InMemoryCredentialStore();
  const gateway = createRealtimeGateway({
    server: app.server,
    resolver: resolver ?? credentials,
    options: { ...DEFAULT_TEST_OPTIONS, ...overrides },
    logger: silentLogger,
    ...hooks,
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = app.server.address() as AddressInfo;
  const clients: TestClient[] = [];

  return {
    url: `ws://127.0.0.1:${port}${REALTIME_PATH}`,
    port,
    app,
    credentials,
    gateway,
    /** Opens a client (without authenticating). */
    async open(
      options: { autoPong?: boolean; path?: string; origin?: string } = {},
    ): Promise<TestClient> {
      const client = await TestClient.connect(
        `ws://127.0.0.1:${port}${options.path ?? REALTIME_PATH}`,
        options,
      );
      clients.push(client);
      return client;
    },
    /** Opens and authenticates a client with the given identity; waits for the initial snapshot. */
    async join(identity: ConnectionIdentity): Promise<TestClient & { credential: string }> {
      const credential = credentials.issue(identity);
      const client = await this.open();
      client.send('connection.authenticate', { credential });
      await client.next('room.snapshot');
      return Object.assign(client, { credential });
    },
    async stop(): Promise<void> {
      for (const client of clients) client.socket.terminate();
      await gateway.close();
      await app.close();
    },
  };
}

export type TestServer = Awaited<ReturnType<typeof startTestServer>>;

export const roomSession = (): RoomSessionId => randomUUID() as RoomSessionId;

/** Fixed context per session, as the server would read it from the database. */
const contexts = new Map<RoomSessionId, RoomContext>();
export function roomContext(roomSessionId: RoomSessionId): RoomContext {
  let context = contexts.get(roomSessionId);
  if (!context) {
    context = {
      roomId: randomUUID() as RoomId,
      name: 'Test room',
      status: 'OPEN',
      publicCode: 'ABC234',
      locale: 'en-GB',
      maxParticipants: 100,
      sessionSequenceNumber: 1,
    };
    contexts.set(roomSessionId, context);
  }
  return context;
}

export const display = (roomSessionId: RoomSessionId): ConnectionIdentity => ({
  clientType: 'DISPLAY',
  roomSessionId,
  room: roomContext(roomSessionId),
});
export const admin = (roomSessionId: RoomSessionId): ConnectionIdentity => ({
  clientType: 'HOST',
  roomSessionId,
  room: roomContext(roomSessionId),
  hostUserId: randomUUID() as UserId,
});
export const controller = (roomSessionId: RoomSessionId, nickname: string): ConnectionIdentity => ({
  clientType: 'CONTROLLER',
  roomSessionId,
  room: roomContext(roomSessionId),
  participant: { participantId: randomUUID() as ParticipantId, nickname },
});

/** Test client: keeps every message received and allows waiting by type, without a fixed `sleep`. */
export class TestClient {
  readonly socket: WebSocket;
  readonly received: ServerMessage[] = [];
  private readonly waiters: {
    match: (m: ServerMessage) => boolean;
    resolve: (m: ServerMessage) => void;
  }[] = [];
  private cursor = 0;
  readonly closed: Promise<{ code: number; reason: string }>;

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.on('message', (data) => {
      const text = rawToString(data);
      const parsed = parseServerMessage(JSON.parse(text));
      if (!parsed.ok) throw new Error(`server sent a message outside the contract: ${text}`);
      this.received.push(parsed.message);
      for (const waiter of [...this.waiters]) {
        if (waiter.match(parsed.message)) {
          this.waiters.splice(this.waiters.indexOf(waiter), 1);
          waiter.resolve(parsed.message);
        }
      }
    });
    this.closed = new Promise((resolve) => {
      socket.on('close', (code, reason) => {
        resolve({ code, reason: reason.toString() });
      });
    });
  }

  /** Without `origin`, the client does not send the header, like a client that is not a browser. */
  static connect(
    url: string,
    options: { autoPong?: boolean; origin?: string } = {},
  ): Promise<TestClient> {
    const socket = new WebSocket(url, {
      autoPong: options.autoPong ?? true,
      ...(options.origin ? { origin: options.origin } : {}),
    });
    const client = new TestClient(socket);
    return new Promise((resolve, reject) => {
      socket.once('open', () => {
        resolve(client);
      });
      socket.once('error', reject);
    });
  }

  /** Sends a message in the protocol envelope and returns the `messageId`. */
  send<T extends ClientMessage['type']>(
    type: T,
    payload: Extract<ClientMessage, { type: T }>['payload'],
    messageId: string = randomUUID(),
  ): string {
    this.sendRaw(JSON.stringify({ protocolVersion: 1, messageId, type, payload }));
    return messageId;
  }

  sendRaw(data: string | Buffer): void {
    this.socket.send(data);
  }

  /** Next message (from the last one consumed) that satisfies the filter. */
  next<T extends ServerMessage['type']>(
    type: T,
    match: (message: Extract<ServerMessage, { type: T }>) => boolean = () => true,
    timeoutMs = 2_000,
  ): Promise<Extract<ServerMessage, { type: T }>> {
    const predicate = (message: ServerMessage): message is Extract<ServerMessage, { type: T }> =>
      message.type === type && match(message as Extract<ServerMessage, { type: T }>);
    const index = this.received.findIndex((message, i) => i >= this.cursor && predicate(message));
    if (index >= 0) {
      this.cursor = index + 1;
      return Promise.resolve(this.received[index] as Extract<ServerMessage, { type: T }>);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`timeout waiting for ${type}`));
      }, timeoutMs);
      this.waiters.push({
        match: predicate,
        resolve: (message) => {
          clearTimeout(timer);
          this.cursor = this.received.indexOf(message) + 1;
          resolve(message as Extract<ServerMessage, { type: T }>);
        },
      });
    });
  }

  /** First message already received of the type, regardless of what `next` has already consumed. */
  first<T extends ServerMessage['type']>(type: T): Extract<ServerMessage, { type: T }> {
    const found = this.received.find((message) => message.type === type);
    if (!found) throw new Error(`no ${type} message received`);
    return found as Extract<ServerMessage, { type: T }>;
  }

  types(): string[] {
    return this.received.map((message) => message.type);
  }
}
