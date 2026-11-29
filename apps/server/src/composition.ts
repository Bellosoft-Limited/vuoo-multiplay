import type { ExperienceRegistry } from '@vuoo/experience-sdk';

import type { AppDependencies } from './app.js';
import {
  createCiatecSignIn,
  type CiatecApi,
  type ProviderUserRepository,
} from './application/ciatec-sign-in.js';
import {
  createLocalSignIn,
  type LocalAccountRepository,
  type PasswordHasher,
} from './application/local-sign-in.js';
import { createUserSessions, type UserSessionRepository } from './application/user-sessions.js';
import {
  AdminRealtimeCredentialStore,
  createAdminRealtimeCredentials,
  type AdminRoomSessionLookup,
} from './application/admin-realtime-credential.js';
import {
  createParticipantJoin,
  type ParticipantJoinStore,
} from './application/participant-join.js';
import { createDisplayPairing, PairingCodeStore } from './application/display-pairing.js';
import { createExperienceControl } from './application/experience-control.js';
import { createPublicCatalog, type PublicRoomStore } from './application/public-catalog.js';
import { createRoomCreation, type RoomCreationLimits } from './application/room-creation.js';
import { createRoomLifecycle, type RoomLifecycleStore } from './application/room-lifecycle.js';
import { createRoomQueries, type RoomRepository } from './application/rooms.js';
import { experienceRegistry as shippedExperiences } from './experiences.js';
import { uuidv7 } from './persistence/uuid-v7.js';
import { createAdminCredentialResolver } from './realtime/admin-credentials.js';
import { createCompositeCredentialResolver } from './realtime/composite-resolver.js';
import type { CredentialResolver } from './realtime/credentials.js';
import {
  createDisplayCredentialResolver,
  type DisplayCredentialLookup,
} from './realtime/display-credentials.js';
import type { GatewayLogger, RealtimeGateway } from './realtime/gateway.js';
import {
  createParticipantCredentialResolver,
  type ParticipantCredentialLookup,
} from './realtime/participant-credentials.js';
import {
  createPresenceRecorder,
  type ParticipantPresenceStore,
} from './realtime/presence-recorder.js';
import { createExperienceSessions } from './runtime/sessions.js';
import { generatePublicCode } from './security/public-code.js';

/** Ports the backend provides: PostgreSQL in main.ts, memory or database in tests. */
export interface ServerPorts {
  userRepository: UserSessionRepository & LocalAccountRepository & ProviderUserRepository;
  passwords: PasswordHasher;
  /** api.ciatec.org (identity/ciatec-api.ts in main.ts; a fake in tests). */
  ciatecApi: CiatecApi;
  roomRepository: RoomRepository;
  publicRoomStore: PublicRoomStore;
  lifecycleStore: RoomLifecycleStore;
  joinStore: ParticipantJoinStore;
  displayLookup: DisplayCredentialLookup;
  participantLookup: ParticipantCredentialLookup;
  adminLookup: AdminRoomSessionLookup;
  presenceStore: ParticipantPresenceStore;
}

export type ComposedAppDependencies = Pick<
  AppDependencies,
  | 'userSessions'
  | 'localSignIn'
  | 'ciatecSignIn'
  | 'rooms'
  | 'publicCatalog'
  | 'roomCreation'
  | 'experiences'
  | 'roomLifecycle'
  | 'experienceControl'
  | 'participantJoin'
  | 'adminRealtimeCredentials'
  | 'displayPairing'
>;

/**
 * Manual composition of the dependencies (docs/stack.md §6.1), shared by main.ts and the end-to-end suites,
 * so that a wiring error here shows up in the tests.
 * The gateway is created after the app (it needs the HTTP server): `bindGateway` closes the cycle.
 */
export function composeServer(
  ports: ServerPorts,
  options: {
    adminCredentialTtlMs: number;
    /**
     * Failures outside the critical path: presence recording, the room experience and the revocation of
     * a CIATEC refresh token.
     */
    presenceLogger: Pick<GatewayLogger, 'error' | 'warn'>;
    /** Clock of the Admin credential store (tests advance the time). */
    clock?: () => number;
    /** Maximum age of the open session (ADR-0006; default 24 h). */
    roomSessionMaxAgeMs?: number;
    /** Reconnection tolerance window, the same as the gateway's (ADR-0002; default 60 s). */
    resumeWindowMs?: number;
    /** Per-user room creation limits (ADR-0006); the domain values by default, raised only by the E2E server. */
    roomCreationLimits?: RoomCreationLimits;
    /**
     * Starts the experience when a room session starts (ADR-0008); on by default. Off only in tests of the manual
     * lifecycle (start, stop, start again).
     */
    autoStartExperience?: boolean;
    /** Experiences the server hosts; the shipped registry by default, a fixture only in tests. */
    experiences?: ExperienceRegistry;
  },
) {
  const experienceRegistry = options.experiences ?? shippedExperiences;
  const now = () => new Date();
  const generateId = () => uuidv7();
  let gateway: Pick<RealtimeGateway, 'closeRoom' | 'liveRoom'> | undefined;

  const adminCredentialStore = new AdminRealtimeCredentialStore({
    ttlMs: options.adminCredentialTtlMs,
    ...(options.clock ? { now: options.clock } : {}),
  });
  const pairingCodes = new PairingCodeStore({
    ...(options.clock ? { now: options.clock } : {}),
  });
  // In-memory experience instances per session (ADR-0007); they publish to the gateway's LiveRoom.
  const experiences = createExperienceSessions({
    registry: experienceRegistry,
    rooms: (roomSessionId) => gateway?.liveRoom(roomSessionId),
    generateId,
    onError: (error, roomSessionId) => {
      options.presenceLogger.error({ err: error, roomSessionId }, 'room experience failure');
    },
  });
  const userSessions = createUserSessions({ repository: ports.userRepository, generateId, now });
  const localSignIn = createLocalSignIn({
    accounts: ports.userRepository,
    passwords: ports.passwords,
    sessions: userSessions,
    generateId,
  });
  const ciatecSignIn = createCiatecSignIn({
    api: ports.ciatecApi,
    users: ports.userRepository,
    sessions: userSessions,
    generateId,
    now,
    onRevocationFailure: () => {
      options.presenceLogger.warn({ provider: 'ciatec' }, 'CIATEC refresh token not revoked');
    },
  });
  const experienceControl = createExperienceControl({
    lookup: ports.adminLookup,
    sessions: experiences,
    manifestOf: (key) => experienceRegistry.get(key)?.manifest,
    participants: (roomSessionId) =>
      gateway?.liveRoom(roomSessionId)?.experienceParticipants() ?? [],
    onError: (error, roomSessionId) => {
      options.presenceLogger.error({ err: error, roomSessionId }, 'room experience failure');
    },
  });
  const roomLifecycle = createRoomLifecycle({
    store: ports.lifecycleStore,
    generateId,
    now,
    ...(options.roomSessionMaxAgeMs ? { sessionMaxAgeMs: options.roomSessionMaxAgeMs } : {}),
    ...(options.roomCreationLimits
      ? { maxOpenRooms: options.roomCreationLimits.maxOpenRooms }
      : {}),
    onSessionEnded: (roomSessionId, reason) => {
      adminCredentialStore.revokeSession(roomSessionId);
      pairingCodes.revokeSession(roomSessionId);
      // Revoked credentials do not hold open connections: the old session receives room.closed.
      void gateway?.closeRoom(roomSessionId, reason);
    },
    // An open room is a running game (ADR-0008): the experience starts with the session.
    onSessionStarted: (administratorId, roomId) => {
      if (options.autoStartExperience === false) return;
      void experienceControl.execute(administratorId, roomId, 'start', { automatic: true });
    },
  });
  const appDependencies: ComposedAppDependencies = {
    userSessions,
    localSignIn,
    ciatecSignIn,
    rooms: createRoomQueries(ports.roomRepository, now),
    publicCatalog: createPublicCatalog({
      experiences: experienceRegistry,
      rooms: ports.publicRoomStore,
      now,
      ...(options.resumeWindowMs ? { resumeWindowMs: options.resumeWindowMs } : {}),
    }),
    roomCreation: createRoomCreation({
      repository: ports.roomRepository,
      experiences: experienceRegistry,
      generateId,
      generatePublicCode,
      now,
      ...(options.roomCreationLimits ? { limits: options.roomCreationLimits } : {}),
    }),
    experiences: experienceRegistry,
    roomLifecycle,
    experienceControl,
    participantJoin: createParticipantJoin({
      store: ports.joinStore,
      manifestOf: (key) => experienceRegistry.get(key)?.manifest,
      generateId,
      now,
      ...(options.resumeWindowMs ? { resumeWindowMs: options.resumeWindowMs } : {}),
    }),
    adminRealtimeCredentials: createAdminRealtimeCredentials({
      lookup: ports.adminLookup,
      store: adminCredentialStore,
    }),
    displayPairing: createDisplayPairing({
      lookup: ports.adminLookup,
      store: pairingCodes,
      manifestOf: (key) => experienceRegistry.get(key)?.manifest,
      issueDisplayCredential: (administratorId, roomId, roomSessionId) =>
        roomLifecycle.issueDisplayCredential(administratorId, roomId, roomSessionId),
      onDisplayReplaced: (roomSessionId) => {
        void gateway?.liveRoom(roomSessionId)?.closeDisplays();
      },
      generateCode: generatePublicCode,
    }),
  };
  const resolver: CredentialResolver = createCompositeCredentialResolver(
    createParticipantCredentialResolver(
      ports.participantLookup,
      options.resumeWindowMs ? { resumeWindowMs: options.resumeWindowMs } : {},
    ),
    createDisplayCredentialResolver(ports.displayLookup),
    createAdminCredentialResolver({ store: adminCredentialStore, lookup: ports.adminLookup }),
  );
  const presence = createPresenceRecorder({
    store: ports.presenceStore,
    logger: options.presenceLogger,
  });

  return {
    localSignIn,
    appDependencies,
    resolver,
    presence,
    experiences,
    adminCredentialStore,
    bindGateway(bound: Pick<RealtimeGateway, 'closeRoom' | 'liveRoom'>): void {
      gateway = bound;
    },
    /**
     * Experiences live in memory, so a server restart leaves open rooms without their game. At startup the server
     * starts it again for every open room (ADR-0008), as if the session had just started. The expiry query with `now`
     * lists exactly the OPEN rooms with an ACTIVE session. Returns how many rooms were looked at.
     */
    async resumeOpenRooms(): Promise<number> {
      const open = await ports.lifecycleStore.findExpiredSessionCandidates(now());
      for (const room of open) {
        await experienceControl.execute(room.administratorId, room.roomId, 'start', {
          automatic: true,
        });
      }
      return open.length;
    },
  };
}

export type ComposedServer = ReturnType<typeof composeServer>;
