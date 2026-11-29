import type { RoomId, UserId } from '@vuoo/domain';

import type { AppDependencies } from '../app.js';
import {
  createCiatecSignIn,
  type CiatecApi,
  type CiatecApiFailure,
  type CiatecUser,
  type ProviderUserRepository,
} from './ciatec-sign-in.js';
import {
  createLocalSignIn,
  type LocalAccountRepository,
  type PasswordHasher,
} from './local-sign-in.js';
import {
  createUserSessions,
  type UserRecord,
  type UserSessionRecord,
  type UserSessionRepository,
} from './user-sessions.js';
import { experienceRegistry } from '../experiences.js';
import { generatePublicCode } from '../security/public-code.js';
import {
  AdminRealtimeCredentialStore,
  createAdminRealtimeCredentials,
} from './admin-realtime-credential.js';
import { createDisplayPairing, PairingCodeStore, type DisplayPairing } from './display-pairing.js';
import { createExperienceControl } from './experience-control.js';
import { createExperienceSessions } from '../runtime/sessions.js';
import { createParticipantJoin } from './participant-join.js';
import { createRoomCreation } from './room-creation.js';
import { createRoomLifecycle } from './room-lifecycle.js';
import { createPublicCatalog } from './public-catalog.js';
import { createRoomQueries } from './rooms.js';
import { InMemoryPublicRoomStore } from './test-support-public-catalog.js';
import { InMemoryParticipantStore } from './test-support-participants.js';
import { InMemoryRoomLifecycleStore } from './test-support-room-lifecycle.js';
import { InMemoryRoomRepository } from './test-support-rooms.js';

/**
 * In-memory users with the same semantics as PostgreSQL: unique `local` e-mail, unique
 * (provider, subject) and unique token_hash.
 */
export class InMemoryUserRepository
  implements UserSessionRepository, LocalAccountRepository, ProviderUserRepository
{
  readonly users = new Map<string, UserRecord>();
  readonly identities = new Map<string, { userId: UserId; provider: string; subject: string }>();
  readonly accounts = new Map<string, { identityId: string; passwordHash: string }>();
  readonly sessions = new Map<string, UserSessionRecord & { id: string; createdAt: Date }>();

  findAccountByEmail(email: string) {
    const account = this.accounts.get(email);
    const identity = account && this.identities.get(account.identityId);
    const user = identity && this.users.get(identity.userId);
    return Promise.resolve(
      account && user ? { passwordHash: account.passwordHash, user } : undefined,
    );
  }

  insertAccount(account: Parameters<LocalAccountRepository['insertAccount']>[0]) {
    if (this.accounts.has(account.email)) return Promise.resolve('EMAIL_TAKEN' as const);
    this.users.set(account.user.id, { ...account.user, status: 'ACTIVE' });
    this.identities.set(account.identityId, {
      userId: account.user.id,
      provider: 'local',
      subject: account.user.id,
    });
    this.accounts.set(account.email, {
      identityId: account.identityId,
      passwordHash: account.passwordHash,
    });
    return Promise.resolve('CREATED' as const);
  }

  upsertProviderUser(input: Parameters<ProviderUserRepository['upsertProviderUser']>[0]) {
    const identity = [...this.identities.values()].find(
      (candidate) => candidate.provider === input.provider && candidate.subject === input.subject,
    );
    const existing = identity && this.users.get(identity.userId);
    if (existing) {
      existing.displayName = input.displayName;
      existing.isOperator = input.isOperator;
      return Promise.resolve({ ...existing });
    }
    const user: UserRecord = {
      id: input.newUserId,
      displayName: input.displayName,
      isOperator: input.isOperator,
      status: 'ACTIVE',
    };
    this.users.set(user.id, user);
    this.identities.set(input.newIdentityId, {
      userId: user.id,
      provider: input.provider,
      subject: input.subject,
    });
    return Promise.resolve({ ...user });
  }

  insertSession(session: {
    id: string;
    userId: UserId;
    tokenHash: string;
    createdAt: Date;
    expiresAt: Date;
  }) {
    const { tokenHash, ...rest } = session;
    this.sessions.set(tokenHash, { ...rest, revokedAt: null });
    return Promise.resolve();
  }

  findSessionByTokenHash(tokenHash: string) {
    const session = this.sessions.get(tokenHash);
    const user = session && this.users.get(session.userId);
    return Promise.resolve(session && user ? { session, user } : undefined);
  }

  revokeSession(tokenHash: string, revokedAt: Date) {
    const session = this.sessions.get(tokenHash);
    if (session && session.revokedAt === null) session.revokedAt = revokedAt;
    return Promise.resolve();
  }
}

/**
 * In-memory api.ciatec.org with the documented behaviour (game-shared/AUTH.md): accounts by e-mail, tokens
 * issued on login and register, `/auth/me` by access token and refresh tokens that `logout` revokes.
 * `failure` forces every call to fail with that reason, as an outage does.
 */
export class FakeCiatecApi implements CiatecApi {
  readonly accounts = new Map<string, { password: string; user: CiatecUser }>();
  readonly accessTokens = new Map<string, CiatecUser>();
  readonly liveRefreshTokens = new Set<string>();
  failure: CiatecApiFailure | undefined;
  /** Fails only `/auth/me` or only the revocation. */
  failMe = false;
  failRevocation = false;
  /** Login answers without a refresh token, as a guest token does. */
  omitRefreshToken = false;
  private issued = 0;

  addAccount(user: Omit<CiatecUser, 'id'> & { id?: string }, password: string): CiatecUser {
    const created = { id: user.id ?? `ciatec-user-${String(this.accounts.size + 1)}`, ...user };
    this.accounts.set(created.email, { password, user: created });
    return created;
  }

  private issue(user: CiatecUser) {
    this.issued += 1;
    const accessToken = `ciatec-access-${String(this.issued)}-secret`;
    const refreshToken = `ciatec-refresh-${String(this.issued)}-secret`;
    this.accessTokens.set(accessToken, user);
    if (this.omitRefreshToken) return { accessToken };
    this.liveRefreshTokens.add(refreshToken);
    return { accessToken, refreshToken };
  }

  login(credentials: { email: string; password: string }) {
    if (this.failure) return Promise.resolve({ ok: false as const, reason: this.failure });
    const account = this.accounts.get(credentials.email);
    if (account?.password !== credentials.password) {
      return Promise.resolve({ ok: false as const, reason: 'INVALID_CREDENTIALS' as const });
    }
    return Promise.resolve({ ok: true as const, value: this.issue(account.user) });
  }

  register(account: { email: string; password: string; name: string }) {
    if (this.failure) return Promise.resolve({ ok: false as const, reason: this.failure });
    if (this.accounts.has(account.email)) {
      return Promise.resolve({ ok: false as const, reason: 'EMAIL_IN_USE' as const });
    }
    const user = this.addAccount(
      { email: account.email, name: account.name, role: 'PLAYER' },
      account.password,
    );
    return Promise.resolve({ ok: true as const, value: this.issue(user) });
  }

  me(accessToken: string) {
    const user = this.accessTokens.get(accessToken);
    if (this.failure || this.failMe || !user) {
      return Promise.resolve({ ok: false as const, reason: 'UNAVAILABLE' as const });
    }
    return Promise.resolve({ ok: true as const, value: user });
  }

  revokeRefreshToken(tokens: { accessToken: string; refreshToken: string }) {
    if (this.failure || this.failRevocation) return Promise.resolve(false);
    return Promise.resolve(this.liveRefreshTokens.delete(tokens.refreshToken));
  }
}

/** Sessions, `local` and `ciatec` sign-in over one in-memory repository, as composition.ts wires them. */
export function inMemoryUserAuth(now: () => Date = () => new Date()) {
  const repository = new InMemoryUserRepository();
  const ciatecApi = new FakeCiatecApi();
  const userSessions = createUserSessions({ repository, generateId: sequentialId, now });
  const localSignIn = createLocalSignIn({
    accounts: repository,
    passwords: fakePasswordHasher,
    sessions: userSessions,
    generateId: sequentialId,
  });
  const ciatecSignIn = createCiatecSignIn({
    api: ciatecApi,
    users: repository,
    sessions: userSessions,
    generateId: sequentialId,
    now,
  });
  return { repository, ciatecApi, userSessions, localSignIn, ciatecSignIn };
}

/** Trivial hasher for fast tests; the real Argon2id is tested in security/password.test.ts. */
export const fakePasswordHasher: PasswordHasher = {
  hash: (password) => Promise.resolve(`hashed:${password}`),
  verify: (password, encoded) => Promise.resolve(encoded === `hashed:${password}`),
  verifyAgainstDummy: () => Promise.resolve(false),
};

/** Controllable clock. */
export function fakeClock(start = new Date('2026-11-06T10:00:00Z')) {
  let current = start.getTime();
  return {
    now: () => new Date(current),
    advance: (ms: number) => {
      current += ms;
    },
  };
}

let sequence = 0;
export const sequentialId = () =>
  `019a0000-0000-7000-8000-${(++sequence).toString(16).padStart(12, '0')}`;

export const TEST_ADMIN_ORIGIN = 'http://localhost:5173';
export const TEST_CONTROLLER_URL = 'http://localhost:5175';

/** In-memory rooms: queries and lifecycle over the same repository. */
export function inMemoryRooms(now: () => Date = () => new Date()) {
  const repository = new InMemoryRoomRepository();
  const store = new InMemoryRoomLifecycleStore(repository);
  const participants = new InMemoryParticipantStore(store);
  const publicRooms = new InMemoryPublicRoomStore(store);
  const adminCredentialStore = new AdminRealtimeCredentialStore({ ttlMs: 60_000 });
  const pairingCodes = new PairingCodeStore();
  const roomLifecycle = createRoomLifecycle({
    store,
    generateId: sequentialId,
    now,
    onSessionEnded: (roomSessionId) => {
      adminCredentialStore.revokeSession(roomSessionId);
      pairingCodes.revokeSession(roomSessionId);
    },
  });
  // No LiveRoom: the lifecycle changes the instance, but there are no connections to notify.
  const experiences = createExperienceSessions({
    registry: experienceRegistry,
    rooms: () => undefined,
    generateId: sequentialId,
    onError: () => {},
  });
  return {
    experiences,
    experienceControl: createExperienceControl({
      lookup: store,
      sessions: experiences,
      manifestOf: (key) => experienceRegistry.get(key)?.manifest,
      participants: () => [],
      onError: () => {},
    }),
    repository,
    store,
    participants,
    publicRooms,
    adminCredentialStore,
    pairingCodes,
    displayPairing: createDisplayPairing({
      lookup: store,
      store: pairingCodes,
      manifestOf: (key) => experienceRegistry.get(key)?.manifest,
      issueDisplayCredential: (administratorId, roomId, roomSessionId) =>
        roomLifecycle.issueDisplayCredential(administratorId, roomId, roomSessionId),
      generateCode: generatePublicCode,
    }),
    adminRealtimeCredentials: createAdminRealtimeCredentials({
      lookup: store,
      store: adminCredentialStore,
    }),
    participantJoin: createParticipantJoin({
      store: participants,
      manifestOf: (key) => experienceRegistry.get(key)?.manifest,
      generateId: sequentialId,
      now,
    }),
    publicCatalog: createPublicCatalog({
      experiences: experienceRegistry,
      rooms: publicRooms,
      now,
    }),
    rooms: createRoomQueries(repository, now),
    roomLifecycle,
    roomCreation: createRoomCreation({
      repository,
      experiences: experienceRegistry,
      generateId: sequentialId,
      generatePublicCode,
      now,
    }),
  };
}

/** Pairs a screen the way the two people do (the owner's code, then the exchange) and returns the Display credential. */
export async function pairDisplay(
  pairing: DisplayPairing,
  administratorId: UserId,
  roomId: RoomId,
): Promise<string> {
  const issued = await pairing.issue(administratorId, roomId);
  if (!issued.ok) throw new Error(`Pairing code refused: ${issued.code}`);
  const redeemed = await pairing.redeem(issued.code);
  if (!redeemed.ok) throw new Error(`Pairing code not redeemed: ${redeemed.code}`);
  return redeemed.credential;
}

/** In-memory `buildApp` dependencies, for tests that do not exercise authentication. */
export function testAppDependencies(overrides: Partial<AppDependencies> = {}): AppDependencies {
  const {
    rooms,
    roomLifecycle,
    roomCreation,
    participantJoin,
    publicCatalog,
    adminRealtimeCredentials,
    displayPairing,
    experienceControl,
  } = inMemoryRooms();
  const { userSessions, localSignIn, ciatecSignIn } = inMemoryUserAuth();
  return {
    checkDatabase: () => Promise.resolve(),
    userSessions,
    localSignIn,
    ciatecSignIn,
    cookies: { secure: false },
    origins: { allowedOrigins: [TEST_ADMIN_ORIGIN] },
    rooms,
    roomLifecycle,
    experienceControl,
    roomCreation,
    participantJoin,
    publicCatalog,
    adminRealtimeCredentials,
    displayPairing,
    experiences: experienceRegistry,
    publicControllerUrl: TEST_CONTROLLER_URL,
    ...overrides,
  };
}
