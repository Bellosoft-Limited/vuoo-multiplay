import { normalizeEmail, type UserId } from '@vuoo/domain';

import type { StartedUserSession, UserRecord, UserSessions } from './user-sessions.js';

// `local` identity provider: e-mail and password accounts created by `pnpm admin:create` (ADR-0005).
// Kept for development, E2E and as the fallback when api.ciatec.org is unavailable.

export interface LocalAccountRepository {
  /** The account with this normalized e-mail and the user its `local` identity belongs to. */
  findAccountByEmail(
    email: string,
  ): Promise<{ passwordHash: string; user: UserRecord } | undefined>;
  /**
   * Creates the user, its `local` identity and the account in one transaction. `EMAIL_TAKEN` when the
   * e-mail already has an account.
   */
  insertAccount(account: {
    user: { id: UserId; displayName: string; isOperator: boolean };
    identityId: string;
    email: string;
    passwordHash: string;
  }): Promise<'CREATED' | 'EMAIL_TAKEN'>;
}

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(password: string, encoded: string): Promise<boolean>;
  /** Spends the time of a real verification and fails; used when the e-mail does not exist. */
  verifyAgainstDummy(password: string): Promise<false>;
}

export type LocalSignInResult =
  ({ ok: true } & StartedUserSession) | { ok: false; code: 'UNAUTHENTICATED' };

export interface LocalSignInDependencies {
  accounts: LocalAccountRepository;
  passwords: PasswordHasher;
  sessions: Pick<UserSessions, 'start'>;
  generateId: () => string;
}

const REFUSED = { ok: false, code: 'UNAUTHENTICATED' } as const;

export function createLocalSignIn(deps: LocalSignInDependencies) {
  const { accounts, passwords } = deps;

  return {
    /** Same result for an unknown e-mail, a wrong password or a disabled user. */
    async signIn(email: string, password: string): Promise<LocalSignInResult> {
      const account = await accounts.findAccountByEmail(normalizeEmail(email));
      const valid = account
        ? await passwords.verify(password, account.passwordHash)
        : await passwords.verifyAgainstDummy(password);
      if (!account || !valid) return REFUSED;
      const session = await deps.sessions.start(account.user);
      return session ? { ok: true, ...session } : REFUSED;
    },

    /** `pnpm admin:create`: there is no public sign-up for `local` accounts (ADR-0005). */
    async createUser(input: {
      email: string;
      displayName: string;
      password: string;
      isOperator: boolean;
    }): Promise<{ ok: true; id: UserId } | { ok: false; code: 'EMAIL_TAKEN' }> {
      const id = deps.generateId() as UserId;
      const result = await accounts.insertAccount({
        user: { id, displayName: input.displayName, isOperator: input.isOperator },
        identityId: deps.generateId(),
        email: normalizeEmail(input.email),
        passwordHash: await passwords.hash(input.password),
      });
      return result === 'CREATED' ? { ok: true, id } : { ok: false, code: 'EMAIL_TAKEN' };
    },
  };
}

export type LocalSignIn = ReturnType<typeof createLocalSignIn>;
