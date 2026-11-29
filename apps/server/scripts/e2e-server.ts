// Server for the E2E tests (apps/e2e): the same composition as main.ts (composition.ts), with the
// in-memory ports of the integration suites and a test operator (`local` user). Never use outside E2E:
// the password hasher is trivial and nothing is written.
import { buildApp } from '../src/app.js';
import {
  FakeCiatecApi,
  InMemoryUserRepository,
  fakePasswordHasher,
  inMemoryRooms,
} from '../src/application/test-support.js';
import { composeServer } from '../src/composition.js';
import { loadConfig, realtimeOptionsFrom, serverSettingsFrom } from '../src/config.js';
import { createRealtimeGateway } from '../src/realtime/gateway.js';

const port = process.env.E2E_SERVER_PORT ?? '3100';
// The web app is also the player's join URL (ADR-0009).
const webOrigin = process.env.E2E_WEB_ORIGIN ?? 'http://localhost:5273';
const displayOrigin = process.env.E2E_DISPLAY_ORIGIN ?? 'http://localhost:5274';
const email = process.env.E2E_ADMIN_EMAIL ?? 'admin@e2e.test';
const password = process.env.E2E_ADMIN_PASSWORD ?? 'strong-password-e2e';

const config = loadConfig({
  NODE_ENV: 'test',
  HOST: '127.0.0.1',
  PORT: port,
  LOG_LEVEL: 'warn',
  // Required by the configuration schema, but not used: the ports are in memory.
  DATABASE_URL: 'postgres://e2e@localhost/memoria',
  PUBLIC_CONTROLLER_URL: webOrigin,
  ADMIN_ALLOWED_ORIGINS: webOrigin,
  REALTIME_ALLOWED_ORIGINS: `${webOrigin},${displayOrigin}`,
  // Every locale project joins participants from the same IP within a minute; the default (30) would refuse them.
  JOIN_RATE_LIMIT_PER_MINUTE: '1000',
});
const settings = serverSettingsFrom(config);

const memory = inMemoryRooms();
const composed = composeServer(
  {
    userRepository: new InMemoryUserRepository(),
    passwords: fakePasswordHasher,
    // No E2E flow signs in with a CIATEC account yet; api.ciatec.org is never called.
    ciatecApi: new FakeCiatecApi(),
    roomRepository: memory.repository,
    publicRoomStore: memory.publicRooms,
    lifecycleStore: memory.store,
    joinStore: memory.participants,
    displayLookup: memory.store,
    participantLookup: memory.participants,
    adminLookup: memory.store,
    presenceStore: memory.participants,
  },
  {
    adminCredentialTtlMs: config.REALTIME_ADMIN_CREDENTIAL_TTL_MS,
    presenceLogger: { error: console.error, warn: console.warn },
    // Every flow of both locale projects signs in as the same operator: the ADR-0006 limits (3 open rooms, 10 per hour)
    // would refuse the fourth room of the run. The limits themselves are covered by the server tests.
    roomCreationLimits: { maxOpenRooms: 1000, maxCreations: 1000, windowMs: 60 * 60 * 1000 },
  },
);

const created = await composed.localSignIn.createUser({
  email,
  displayName: 'Admin E2E',
  password,
  isOperator: true,
});
if (!created.ok) throw new Error('Failed to create the test user');

const app = buildApp(
  {
    ...composed.appDependencies,
    checkDatabase: () => Promise.resolve(),
    cookies: { secure: false },
    origins: { allowedOrigins: settings.allowedOrigins },
    publicControllerUrl: settings.publicControllerUrl,
    joinAttemptsPerMinute: config.JOIN_RATE_LIMIT_PER_MINUTE,
    // Same reason as the room creation limits: every flow pairs screens as the same operator, and both locale
    // projects can run within one minute. The limit itself is covered by display-pairing.test.ts.
    pairingCodesPerUserPerMinute: 1000,
  },
  { logger: { level: config.LOG_LEVEL } },
);
const realtime = createRealtimeGateway({
  server: app.server,
  resolver: composed.resolver,
  options: realtimeOptionsFrom(config, settings),
  logger: app.log.child({ component: 'realtime' }),
  presence: composed.presence,
  experiences: composed.experiences,
});
composed.bindGateway(realtime);

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void realtime
      .close()
      .then(() => app.close())
      .finally(() => process.exit(0));
  });
}

await app.listen({ host: config.HOST, port: config.PORT });
