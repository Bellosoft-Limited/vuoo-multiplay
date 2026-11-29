// Support for the end-to-end realtime suites: the same composition as main.ts (composition.ts),
// over memory or over PostgreSQL (DATABASE_URL), with real credentials.
import { randomUUID } from 'node:crypto';

import type { Locale, RoomSummary } from '@vuoo/contracts';
import type { UserId, ParticipantId, ParticipantStatus } from '@vuoo/domain';
import type { ExperienceRegistry } from '@vuoo/experience-sdk';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect } from 'vitest';

import {
  FakeCiatecApi,
  InMemoryUserRepository,
  fakePasswordHasher,
  inMemoryRooms,
} from '../application/test-support.js';
import { composeServer, type ServerPorts } from '../composition.js';
import { ADMIN_SESSION_COOKIE } from '../http/session-cookie.js';
import { createDatabase } from '../persistence/database.js';
import {
  createParticipantCredentialLookup,
  createParticipantJoinStore,
  createParticipantPresenceStore,
} from '../persistence/participant-store.js';
import {
  createAdminRoomSessionLookup,
  createDisplayCredentialLookup,
  createRoomLifecycleStore,
} from '../persistence/room-lifecycle-store.js';
import { createPublicCatalogStore } from '../persistence/public-catalog-store.js';
import { createRoomRepository } from '../persistence/room-repository.js';
import { createUserRepository } from '../persistence/user-repository.js';
import {
  displayCredentials,
  localAccounts,
  participantSessions,
  participants,
  roomSessions,
  rooms,
  userIdentities,
  userSessions,
  users,
} from '../persistence/schema.js';
import type { CredentialResolver } from './credentials.js';
import { startTestServer, type TestClient, type TestServer } from './test-support.js';

const PASSWORD = 'strong-password-123';
export const ADMIN_TTL_MS = 60_000;

/** Ports each backend provides; the rest is assembled by composeServer, as in main.ts. */
interface BackendPorts extends Omit<ServerPorts, 'passwords' | 'ciatecApi'> {
  /** Recorded state of the participant, for assertions. */
  participantStatus: (participantId: string) => Promise<ParticipantStatus | undefined>;
  /** Moves back the session opening, to simulate a session open for hours. */
  backdateSession: (roomSessionId: string, openedAt: Date) => Promise<void>;
}

interface Backend {
  ports: () => BackendPorts;
  trackUser: (id: UserId) => void;
  trackRoom: (id: string) => void;
  close?: () => Promise<void>;
}

function assemble(
  ports: BackendPorts,
  clock: { now: () => number },
  resumeWindowMs?: number,
  autoStartExperience = false,
  experiences?: ExperienceRegistry,
) {
  const presenceErrors: unknown[] = [];
  const composed = composeServer(
    { ...ports, passwords: fakePasswordHasher, ciatecApi: new FakeCiatecApi() },
    {
      adminCredentialTtlMs: ADMIN_TTL_MS,
      clock: clock.now,
      ...(resumeWindowMs ? { resumeWindowMs } : {}),
      // The suites drive the experience lifecycle by hand unless a test asks for the automatic start (ADR-0008).
      autoStartExperience,
      // The shipped registry (TypeShot) unless a test needs a fixture with other properties.
      ...(experiences ? { experiences } : {}),
      presenceLogger: {
        error: (object) => {
          presenceErrors.push(object);
        },
        warn: (object) => {
          presenceErrors.push(object);
        },
      },
    },
  );
  return { ...composed, deps: composed.appDependencies, presenceErrors };
}

function memoryBackend(): Backend {
  return {
    ports: () => {
      const memory = inMemoryRooms();
      return {
        userRepository: new InMemoryUserRepository(),
        roomRepository: memory.repository,
        publicRoomStore: memory.publicRooms,
        lifecycleStore: memory.store,
        joinStore: memory.participants,
        displayLookup: memory.store,
        participantLookup: memory.participants,
        adminLookup: memory.store,
        presenceStore: memory.participants,
        participantStatus: (participantId) =>
          Promise.resolve(memory.store.participants.get(participantId)?.status),
        backdateSession: (roomSessionId, openedAt) => {
          const session = memory.store.sessions.get(roomSessionId);
          if (session) session.openedAt = openedAt;
          return Promise.resolve();
        },
      };
    },
    trackUser: () => {},
    trackRoom: () => {},
  };
}

function databaseBackend(databaseUrl: string): Backend {
  const database = createDatabase(databaseUrl, () => {});
  const createdUsers: string[] = [];
  const createdRooms: string[] = [];
  return {
    ports: () => ({
      userRepository: createUserRepository(database),
      roomRepository: createRoomRepository(database),
      publicRoomStore: createPublicCatalogStore(database),
      lifecycleStore: createRoomLifecycleStore(database),
      joinStore: createParticipantJoinStore(database),
      displayLookup: createDisplayCredentialLookup(database),
      participantLookup: createParticipantCredentialLookup(database),
      adminLookup: createAdminRoomSessionLookup(database),
      presenceStore: createParticipantPresenceStore(database),
      participantStatus: async (participantId) => {
        const [row] = await database.db
          .select({ status: participants.status })
          .from(participants)
          .where(eq(participants.id, participantId));
        return row?.status as ParticipantStatus | undefined;
      },
      backdateSession: async (roomSessionId, openedAt) => {
        await database.db
          .update(roomSessions)
          .set({ openedAt })
          .where(eq(roomSessions.id, roomSessionId));
      },
    }),
    trackUser: (id) => createdUsers.push(id),
    trackRoom: (id) => createdRooms.push(id),
    async close() {
      const { db } = database;
      if (createdRooms.length > 0) {
        const sessionIds = (
          await db
            .select({ id: roomSessions.id })
            .from(roomSessions)
            .where(inArray(roomSessions.roomId, createdRooms))
        ).map((s) => s.id);
        if (sessionIds.length > 0) {
          await db
            .delete(participantSessions)
            .where(inArray(participantSessions.roomSessionId, sessionIds));
          await db.delete(participants).where(inArray(participants.roomSessionId, sessionIds));
          await db
            .delete(displayCredentials)
            .where(inArray(displayCredentials.roomSessionId, sessionIds));
          await db.delete(roomSessions).where(inArray(roomSessions.id, sessionIds));
        }
        await db.delete(rooms).where(inArray(rooms.id, createdRooms));
      }
      if (createdUsers.length > 0) {
        await db.delete(userSessions).where(inArray(userSessions.userId, createdUsers));
        const identityIds = (
          await db
            .select({ id: userIdentities.id })
            .from(userIdentities)
            .where(inArray(userIdentities.userId, createdUsers))
        ).map((identity) => identity.id);
        if (identityIds.length > 0) {
          await db.delete(localAccounts).where(inArray(localAccounts.identityId, identityIds));
          await db.delete(userIdentities).where(inArray(userIdentities.id, identityIds));
        }
        await db.delete(users).where(inArray(users.id, createdUsers));
      }
      await database.close();
    },
  };
}

/** Test server assembled like main.ts, with helpers for rooms, joining and credentials. */
function createHarness(getBackend: () => Backend) {
  let server: TestServer | undefined;
  let assembled: ReturnType<typeof assemble> | undefined;
  let ports: BackendPorts | undefined;
  let clockOffset = 0;

  const current = () => {
    if (!server || !assembled || !ports) throw new Error('test server not started');
    return { server, assembled, ports };
  };

  const harness = {
    get server(): TestServer {
      return current().server;
    },
    get assembled() {
      return current().assembled;
    },
    /** Moves back the session opening in the backend. */
    backdateSession: (roomSessionId: string, openedAt: Date): Promise<void> =>
      current().ports.backdateSession(roomSessionId, openedAt),
    /** Advances the clock of the Admin credential store. */
    setClockOffset: (ms: number): void => {
      clockOffset = ms;
    },

    start: async (
      options: Parameters<typeof startTestServer>[0] & {
        autoStartExperience?: boolean;
        experiences?: ExperienceRegistry;
      } = {},
    ): Promise<void> => {
      clockOffset = 0;
      ports = getBackend().ports();
      assembled = assemble(
        ports,
        { now: () => Date.now() + clockOffset },
        options.resumeWindowMs,
        options.autoStartExperience,
        options.experiences,
      );
      server = await startTestServer(
        options,
        assembled.resolver,
        { presence: assembled.presence, experiences: assembled.experiences },
        assembled.deps,
      );
      assembled.bindGateway(server.gateway);
    },

    /** Swaps the server for another one with the given resolver, keeping the stores and routes. */
    restartWith: async (
      resolver: CredentialResolver,
      options: Parameters<typeof startTestServer>[0] = {},
    ): Promise<void> => {
      const { assembled: deps } = current();
      await current().server.stop();
      server = await startTestServer(
        options,
        resolver,
        { presence: deps.presence, experiences: deps.experiences },
        deps.deps,
      );
      deps.bindGateway(server.gateway);
    },

    stop: async (): Promise<void> => {
      if (!server || !assembled) return;
      await server.stop();
      await assembled.presence.settled();
      server = undefined;
    },

    administrator: async (): Promise<string> => {
      const email = `rt-${randomUUID().slice(0, 12)}@exemplo.com`;
      const created = await current().assembled.localSignIn.createUser({
        email,
        displayName: 'Admin',
        password: PASSWORD,
        isOperator: true,
      });
      if (!created.ok) throw new Error(created.code);
      getBackend().trackUser(created.id);
      const response = await current().server.app.inject({
        method: 'POST',
        url: '/api/v1/admin/auth/login',
        payload: { email, password: PASSWORD },
      });
      const match = new RegExp(`${ADMIN_SESSION_COOKIE}=([^;]+)`).exec(
        String(response.headers['set-cookie']),
      );
      if (!match?.[1]) throw new Error('login failed');
      return match[1];
    },

    adminPost: (cookie: string, path: string, payload?: object) => {
      return current().server.app.inject({
        method: 'POST',
        url: `/api/v1/admin/rooms${path}`,
        cookies: { [ADMIN_SESSION_COOKIE]: cookie },
        ...(payload ? { payload } : {}),
      });
    },

    /** Creates and opens a TypeShot room by default; TypeShot plays only in pt-BR (its word repertoire). */
    openRoom: async (
      cookie: string,
      body: { maxParticipants?: number; locale?: Locale; experienceKey?: string } = {},
    ) => {
      const created = await harness.adminPost(cookie, '', {
        name: 'Test room',
        experienceKey: 'vuoo.typeshot',
        locale: 'pt-BR',
        ...body,
      });
      expect(created.statusCode).toBe(201);
      const room = created.json<RoomSummary>();
      getBackend().trackRoom(room.id);
      const opened = await harness.adminPost(cookie, `/${room.id}/open`);
      expect(opened.statusCode).toBe(200);
      const result = opened.json<{ session: { id: string; sequenceNumber: number } }>();
      // The Display is paired as the two people do: the owner's code, then the exchange at the big screen (ADR-0008).
      const displayCredential = await harness.pairDisplay(cookie, room.id);
      return {
        roomId: room.id,
        publicCode: room.publicCode ?? '',
        maxParticipants: room.maxParticipants,
        locale: room.locale,
        sessionId: result.session.id,
        sessionSequenceNumber: result.session.sequenceNumber,
        displayCredential,
      };
    },

    /** Pairing code of the open room, then its exchange for a Display credential. */
    pairDisplay: async (cookie: string, roomId: string): Promise<string> => {
      const issued = await harness.adminPost(cookie, `/${roomId}/pairing-code`);
      expect(issued.statusCode).toBe(200);
      const { code } = issued.json<{ code: string }>();
      const paired = await current().server.app.inject({
        method: 'POST',
        url: '/api/v1/display/pair',
        payload: { code },
      });
      expect(paired.statusCode).toBe(200);
      return paired.json<{ credential: string }>().credential;
    },

    /** Real HTTP joining; with the owner's session cookie the credential carries host rights (ADR-0008). */
    join: async (publicCode: string, nickname: string, cookie?: string) => {
      const response = await current().server.app.inject({
        method: 'POST',
        url: '/api/v1/rooms/join',
        payload: { publicCode, nickname },
        ...(cookie ? { cookies: { [ADMIN_SESSION_COOKIE]: cookie } } : {}),
      });
      expect(response.statusCode).toBe(201);
      return response.json<{ participantId: ParticipantId; credential: string; locale?: Locale }>();
    },

    adminCredential: async (cookie: string, roomId: string): Promise<string> => {
      const response = await harness.adminPost(cookie, `/${roomId}/realtime-credential`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      return response.json<{ credential: string; expiresAt: string }>().credential;
    },

    authenticate: async (
      credential: string,
      options: Parameters<TestServer['open']>[0] = {},
    ): Promise<TestClient> => {
      const client = await current().server.open(options);
      client.send('connection.authenticate', { credential });
      return client;
    },

    connect: async (
      credential: string,
      options: Parameters<TestServer['open']>[0] = {},
    ): Promise<TestClient> => {
      const client = await harness.authenticate(credential, options);
      await client.next('room.snapshot');
      return client;
    },

    /** Room open with Display, Controller and Admin connected. */
    fullRoom: async () => {
      const cookie = await harness.administrator();
      const room = await harness.openRoom(cookie);
      const ana = await harness.join(room.publicCode, 'Ana');
      const display = await harness.connect(room.displayCredential);
      const controller = await harness.connect(ana.credential);
      const admin = await harness.connect(await harness.adminCredential(cookie, room.roomId));
      return { cookie, room, ana, display, controller, admin };
    },

    /** Recorded state of the participant after the pending presence recordings. */
    participantStatus: async (participantId: string): Promise<ParticipantStatus | undefined> => {
      await current().assembled.presence.settled();
      return current().ports.participantStatus(participantId);
    },
  };
  return harness;
}

export type RealtimeHarness = ReturnType<typeof createHarness>;

/**
 * Defines the same suite in memory and, with DATABASE_URL, in PostgreSQL. Each test starts with a
 * new server (`harness.start()`), which the test can restart with other options.
 */
export function describeWithBackends(title: string, body: (harness: RealtimeHarness) => void) {
  const define = (name: string, makeBackend: () => Backend) => {
    describe(name, () => {
      let backend: Backend | undefined;
      const harness = createHarness(() => {
        if (!backend) throw new Error('backend not started');
        return backend;
      });
      beforeAll(() => {
        backend = makeBackend();
      });
      afterAll(async () => {
        await backend?.close?.();
      });
      beforeEach(async () => {
        await harness.start();
      });
      afterEach(async () => {
        await harness.stop();
      });
      body(harness);
    });
  };

  define(`${title} in memory`, memoryBackend);
  const databaseUrl = process.env['DATABASE_URL'];
  describe.skipIf(!databaseUrl)('in PostgreSQL (integration)', () => {
    define(`${title} with the database`, () => databaseBackend(databaseUrl ?? ''));
  });
}
