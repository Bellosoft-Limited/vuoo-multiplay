import { EOL } from 'node:os';
import { buildApp } from './app.js';
import { startSessionExpiry } from './application/session-expiry.js';
import { composeServer } from './composition.js';
import {
  InvalidConfigError,
  loadConfig,
  realtimeOptionsFrom,
  serverSettingsFrom,
} from './config.js';
import { loggerOptions } from './logger.js';
import { createCiatecApiClient } from './identity/ciatec-api.js';
import { createDatabase } from './persistence/database.js';
import {
  createParticipantCredentialLookup,
  createParticipantJoinStore,
  createParticipantPresenceStore,
} from './persistence/participant-store.js';
import {
  createAdminRoomSessionLookup,
  createDisplayCredentialLookup,
  createRoomLifecycleStore,
} from './persistence/room-lifecycle-store.js';
import { createPublicCatalogStore } from './persistence/public-catalog-store.js';
import { createRoomRepository } from './persistence/room-repository.js';
import { createUserRepository } from './persistence/user-repository.js';
import { STATIC_MOUNTS } from './http/static-mounts.js';
import { createRealtimeGateway } from './realtime/gateway.js';
import { argon2PasswordHasher } from './security/password.js';

/** Fails fast with the list of missing or invalid variables, without a stack trace. */
function loadStartupConfig() {
  try {
    const loaded = loadConfig(process.env);
    return { config: loaded, settings: serverSettingsFrom(loaded) };
  } catch (error) {
    if (!(error instanceof InvalidConfigError)) throw error;
    process.stderr.write(`${error.message}${EOL}`);
    process.exit(1);
  }
}

// Manual composition of the dependencies (docs/stack.md §6.1); the common part lives in composition.ts.
const { config, settings } = loadStartupConfig();
const database = createDatabase(config.DATABASE_URL, (error) => {
  app.log.error({ err: error }, 'idle database connection closed');
});
const adminRoomSessions = createAdminRoomSessionLookup(database);
const composed = composeServer(
  {
    userRepository: createUserRepository(database),
    passwords: argon2PasswordHasher,
    ciatecApi: createCiatecApiClient({ baseUrl: config.CIATEC_API_URL }),
    roomRepository: createRoomRepository(database),
    publicRoomStore: createPublicCatalogStore(database),
    lifecycleStore: createRoomLifecycleStore(database),
    joinStore: createParticipantJoinStore(database),
    displayLookup: createDisplayCredentialLookup(database),
    participantLookup: createParticipantCredentialLookup(database),
    adminLookup: adminRoomSessions,
    presenceStore: createParticipantPresenceStore(database),
  },
  {
    adminCredentialTtlMs: config.REALTIME_ADMIN_CREDENTIAL_TTL_MS,
    roomSessionMaxAgeMs: config.ROOM_SESSION_MAX_AGE_MS,
    resumeWindowMs: config.REALTIME_RESUME_WINDOW_MS,
    // The app logger only exists after buildApp; presence is only recorded after listen.
    presenceLogger: {
      error: (object, message) => {
        realtimeLogger.error(object, message);
      },
      warn: (object, message) => {
        realtimeLogger.warn(object, message);
      },
    },
  },
);
const app = buildApp(
  {
    ...composed.appDependencies,
    checkDatabase: database.check,
    cookies: { secure: config.NODE_ENV === 'production' && config.DEPLOY_TARGET === 'production' },
    origins: { allowedOrigins: settings.allowedOrigins },
    publicControllerUrl: settings.publicControllerUrl,
    staticApps:
      config.STATIC_ROOT === undefined
        ? undefined
        : { root: config.STATIC_ROOT, mounts: STATIC_MOUNTS },
    joinAttemptsPerMinute: config.JOIN_RATE_LIMIT_PER_MINUTE,
  },
  { logger: loggerOptions(config), trustProxy: config.TRUST_PROXY },
);

const realtimeLogger = app.log.child({ component: 'realtime' });
const { presence } = composed;
const realtime = createRealtimeGateway({
  server: app.server,
  resolver: composed.resolver,
  options: realtimeOptionsFrom(config, settings),
  logger: realtimeLogger,
  presence,
  experiences: composed.experiences,
});
composed.bindGateway(realtime);

// A session open for 24 h is closed (ADR-0006); the first round catches those that expired
// while the server was stopped.
const roomLogger = app.log.child({ component: 'room-expiry' });
const sessionExpiry = startSessionExpiry({
  runner: composed.appDependencies.roomLifecycle,
  intervalMs: config.ROOM_SESSION_EXPIRY_CHECK_INTERVAL_MS,
  onExpired: (count) => {
    roomLogger.info({ count }, 'expired sessions closed');
  },
  onError: (error) => {
    roomLogger.error({ err: error }, 'session expiry failure');
  },
});

async function shutdown(signal: string): Promise<void> {
  app.log.info({ signal }, 'shutting down server');
  // Stops expiry before the gateway: a round in progress still warns the connections.
  await sessionExpiry.stop();
  await realtime.close();
  // Records the pending presence before closing the database pool.
  await presence.settled();
  await app.close();
  await database.close();
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, (received) => {
    shutdown(received).then(
      () => process.exit(0),
      (error: unknown) => {
        app.log.error({ err: error }, 'shutdown failure');
        process.exit(1);
      },
    );
  });
}

await app.listen({ host: config.HOST, port: config.PORT });

// Open rooms get their game back after a restart (ADR-0008).
composed.resumeOpenRooms().then(
  (count) => {
    roomLogger.info({ count }, 'open rooms resumed');
  },
  (error: unknown) => {
    roomLogger.error({ err: error }, 'failure resuming open rooms');
  },
);
