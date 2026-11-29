import { meetsCiatecPasswordPolicy } from '@vuoo/contracts';
import { USER_DISPLAY_NAME_MAX_LENGTH, normalizeEmail, type UserId } from '@vuoo/domain';

import type { StartedUserSession, UserRecord, UserSessions } from './user-sessions.js';

// `ciatec` identity provider: sign-in and sign-up relayed to api.ciatec.org on the server (ADR-0005).
// The password and the CIATEC tokens live only in memory during the request: they are never stored,
// logged or returned. The CIATEC refresh token is revoked as soon as the user is known.

/** Tokens returned by the API on login and register. A guest login carries no refresh token. */
export interface CiatecTokens {
  accessToken: string;
  refreshToken?: string | undefined;
}

/** The fields of `GET /auth/me` this platform reads. The e-mail is read only to refuse guests. */
export interface CiatecUser {
  id: string;
  email: string;
  name: string;
  role: string;
}

/**
 * Why the API refused. `UNAVAILABLE` covers network errors, timeouts, 5xx, rate limiting by the API and
 * any answer outside the documented contract.
 */
export type CiatecApiFailure =
  'INVALID_CREDENTIALS' | 'EMAIL_IN_USE' | 'WEAK_PASSWORD' | 'UNAVAILABLE';

export type CiatecApiResult<T> = { ok: true; value: T } | { ok: false; reason: CiatecApiFailure };

/** Port of the api.ciatec.org client (adapter in `identity/ciatec-api.ts`). It never throws. */
export interface CiatecApi {
  login(credentials: { email: string; password: string }): Promise<CiatecApiResult<CiatecTokens>>;
  register(account: {
    email: string;
    password: string;
    name: string;
  }): Promise<CiatecApiResult<CiatecTokens>>;
  me(accessToken: string): Promise<CiatecApiResult<CiatecUser>>;
  /** Revokes this refresh token only (`POST /auth/logout` with it in the body); `true` when revoked. */
  revokeRefreshToken(tokens: Required<CiatecTokens>): Promise<boolean>;
}

/** Users of an external provider, keyed by (provider, subject) (docs/domain-model.md §3.1.1). */
export interface ProviderUserRepository {
  /**
   * Finds the user of the identity and refreshes its display name and operator flag, or creates the user
   * and the identity with the given ids. The status is never changed: a disabled user stays disabled.
   */
  upsertProviderUser(input: {
    provider: 'ciatec';
    subject: string;
    displayName: string;
    isOperator: boolean;
    newUserId: UserId;
    newIdentityId: string;
    now: Date;
  }): Promise<UserRecord>;
}

export type CiatecSignInErrorCode =
  | 'INVALID_CREDENTIALS'
  | 'EMAIL_IN_USE'
  | 'WEAK_PASSWORD'
  | 'GUEST_ACCOUNT_NOT_ALLOWED'
  | 'USER_DISABLED'
  | 'IDENTITY_PROVIDER_UNAVAILABLE';

export type CiatecSignInResult =
  ({ ok: true } & StartedUserSession) | { ok: false; code: CiatecSignInErrorCode };

export interface CiatecSignInDependencies {
  api: CiatecApi;
  users: ProviderUserRepository;
  sessions: Pick<UserSessions, 'start'>;
  generateId: () => string;
  now: () => Date;
  /** The refresh token could not be revoked; it expires on its own at the API (7 days). */
  onRevocationFailure?: () => void;
}

/** CIATEC guests (`POST /auth/guest`) are refused: guests here are anonymous participants (ADR-0005). */
const GUEST_EMAIL_DOMAIN = '@guest.ciatec.org';
/** The only CIATEC role read here: it makes the user an operator (ADR-0005). */
const CIATEC_OPERATOR_ROLE = 'ADMIN';

const isGuestEmail = (email: string) => normalizeEmail(email).endsWith(GUEST_EMAIL_DOMAIN);

const failure = (code: CiatecSignInErrorCode) => ({ ok: false, code }) as const;

function apiFailure(reason: CiatecApiFailure) {
  return failure(reason === 'UNAVAILABLE' ? 'IDENTITY_PROVIDER_UNAVAILABLE' : reason);
}

/** Display name within the user limits (1–100 code points after trimming); `undefined` when blank. */
function displayNameFrom(name: string): string | undefined {
  const trimmed = name.trim();
  if (trimmed === '') return undefined;
  return Array.from(trimmed).slice(0, USER_DISPLAY_NAME_MAX_LENGTH).join('').trim();
}

export function createCiatecSignIn(deps: CiatecSignInDependencies) {
  const { api } = deps;

  /** Reads the user with the fresh access token, revoking the refresh token whatever the outcome. */
  async function readUser(tokens: CiatecTokens): Promise<CiatecApiResult<CiatecUser>> {
    try {
      return await api.me(tokens.accessToken);
    } finally {
      const { refreshToken } = tokens;
      if (refreshToken !== undefined) {
        const revoked = await api.revokeRefreshToken({
          accessToken: tokens.accessToken,
          refreshToken,
        });
        if (!revoked) deps.onRevocationFailure?.();
      }
    }
  }

  async function startSession(tokens: CiatecTokens): Promise<CiatecSignInResult> {
    const me = await readUser(tokens);
    if (!me.ok) return failure('IDENTITY_PROVIDER_UNAVAILABLE');
    if (isGuestEmail(me.value.email)) return failure('GUEST_ACCOUNT_NOT_ALLOWED');
    const displayName = displayNameFrom(me.value.name);
    if (displayName === undefined) return failure('IDENTITY_PROVIDER_UNAVAILABLE');

    const user = await deps.users.upsertProviderUser({
      provider: 'ciatec',
      subject: me.value.id,
      displayName,
      isOperator: me.value.role === CIATEC_OPERATOR_ROLE,
      newUserId: deps.generateId() as UserId,
      newIdentityId: deps.generateId(),
      now: deps.now(),
    });
    const session = await deps.sessions.start(user);
    return session ? { ok: true, ...session } : failure('USER_DISABLED');
  }

  return {
    async signIn(email: string, password: string): Promise<CiatecSignInResult> {
      // A guest has no usable password at the API; refusing here saves the call.
      if (isGuestEmail(email)) return failure('GUEST_ACCOUNT_NOT_ALLOWED');
      const login = await api.login({ email, password });
      if (!login.ok) return apiFailure(login.reason);
      return startSession(login.value);
    },

    /** Creates the CIATEC account (role `PLAYER`, assigned by the API) and signs in. */
    async signUp(input: {
      email: string;
      password: string;
      displayName: string;
    }): Promise<CiatecSignInResult> {
      if (isGuestEmail(input.email)) return failure('GUEST_ACCOUNT_NOT_ALLOWED');
      if (!meetsCiatecPasswordPolicy(input.password)) return failure('WEAK_PASSWORD');
      const registered = await api.register({
        email: input.email,
        password: input.password,
        name: input.displayName,
      });
      if (!registered.ok) return apiFailure(registered.reason);
      return startSession(registered.value);
    },
  };
}

export type CiatecSignIn = ReturnType<typeof createCiatecSignIn>;
