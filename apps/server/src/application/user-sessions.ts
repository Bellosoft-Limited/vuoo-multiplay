import type { UserProfile } from '@vuoo/contracts';
import {
  isUserSessionActive,
  userSessionExpiresAt,
  type UserId,
  type UserStatus,
} from '@vuoo/domain';

import { generateToken, hashToken } from '../security/tokens.js';

// User sessions (ADR-0005). Provider-agnostic: a sign-in provider (`local` e-mail and
// password, `ciatec` through api.ciatec.org) verifies the person, resolves the user and calls `start`.
// From then on the session is the same for every provider.

export interface UserRecord {
  id: UserId;
  displayName: string;
  isOperator: boolean;
  status: UserStatus;
}

export interface UserSessionRecord {
  userId: UserId;
  expiresAt: Date;
  revokedAt: Date | null;
}

export interface UserSessionRepository {
  insertSession(session: {
    id: string;
    userId: UserId;
    tokenHash: string;
    createdAt: Date;
    expiresAt: Date;
  }): Promise<void>;
  /** Session and owning user, looked up by the token hash. */
  findSessionByTokenHash(
    tokenHash: string,
  ): Promise<{ session: UserSessionRecord; user: UserRecord } | undefined>;
  revokeSession(tokenHash: string, revokedAt: Date): Promise<void>;
}

export interface AuthenticatedUser {
  user: UserProfile & { id: UserId };
  expiresAt: Date;
}

/** The plain token exists only here, to go into the cookie; the database keeps its SHA-256 hash. */
export type StartedUserSession = AuthenticatedUser & { token: string };

export interface UserSessionDependencies {
  repository: UserSessionRepository;
  generateId: () => string;
  now: () => Date;
}

const profile = (user: UserRecord): AuthenticatedUser['user'] => ({
  id: user.id,
  displayName: user.displayName,
  isOperator: user.isOperator,
});

export function createUserSessions(deps: UserSessionDependencies) {
  const { repository } = deps;

  return {
    /**
     * Opens a 12 h session for a user a provider has already verified. A disabled user gets none
     * (`undefined`), so every provider refuses it the same way.
     */
    async start(user: UserRecord): Promise<StartedUserSession | undefined> {
      if (user.status !== 'ACTIVE') return undefined;
      const token = generateToken();
      const createdAt = deps.now();
      const expiresAt = userSessionExpiresAt(createdAt);
      await repository.insertSession({
        id: deps.generateId(),
        userId: user.id,
        tokenHash: hashToken(token),
        createdAt,
        expiresAt,
      });
      return { token, user: profile(user), expiresAt };
    },

    /** Resolves the cookie token to the user; an expired or revoked session, or a disabled user, does not authenticate. */
    async authenticate(token: string): Promise<AuthenticatedUser | undefined> {
      const found = await repository.findSessionByTokenHash(hashToken(token));
      if (!found) return undefined;
      if (!isUserSessionActive(found.session, deps.now())) return undefined;
      if (found.user.status !== 'ACTIVE') return undefined;
      return { user: profile(found.user), expiresAt: found.session.expiresAt };
    },

    /** Sign-out: revokes only this session; idempotent. */
    async end(token: string): Promise<void> {
      await repository.revokeSession(hashToken(token), deps.now());
    },
  };
}

export type UserSessions = ReturnType<typeof createUserSessions>;
