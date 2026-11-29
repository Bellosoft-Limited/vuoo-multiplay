// User, UserIdentity and UserSession (docs/domain-model.md §3.1; ADR-0005).

export const USER_STATUSES = ['ACTIVE', 'DISABLED'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

/**
 * Who vouches for a person (ADR-0005). `local`: e-mail and password accounts created by `pnpm admin:create`
 * (the former administrators of ADR-0005). `ciatec`: accounts of `api.ciatec.org`, whose subject is the API
 * user id.
 */
export const IDENTITY_PROVIDERS = ['local', 'ciatec'] as const;
export type IdentityProvider = (typeof IDENTITY_PROVIDERS)[number];

export const USER_DISPLAY_NAME_MAX_LENGTH = 100;

export const USER_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export const LOCAL_PASSWORD_MIN_LENGTH = 12;
/** The upper limit avoids a disproportionate hash cost for huge inputs. */
export const LOCAL_PASSWORD_MAX_LENGTH = 1024;

/** The e-mail is the sign-in name of a `local` account: unique and normalized to lowercase (docs/domain-model.md §3.1.2). */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function userSessionExpiresAt(createdAt: Date): Date {
  return new Date(createdAt.getTime() + USER_SESSION_TTL_MS);
}

export function isUserSessionActive(
  session: { expiresAt: Date; revokedAt: Date | null },
  now: Date,
): boolean {
  return session.revokedAt === null && now.getTime() < session.expiresAt.getTime();
}
