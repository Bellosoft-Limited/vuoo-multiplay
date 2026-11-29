import {
  LOCAL_PASSWORD_MAX_LENGTH,
  LOCAL_PASSWORD_MIN_LENGTH,
  USER_DISPLAY_NAME_MAX_LENGTH,
} from '@vuoo/domain';
import { z } from 'zod';

import { idSchema, isoDateTimeSchema } from '../realtime/common.js';
import { errorCodeSchema, type ErrorCode } from '../realtime/errors.js';

// User sign-in (ADR-0005). The `local` provider (e-mail and password) answers under /api/v1/admin/auth
// until the web app moves the routes to /api/v1/auth. Sign-in and sign-up with a CIATEC
// account answer under /api/v1/auth.

/** HTTP error body, in the same code format as the protocol (docs/stack.md §6.2). */
export const httpErrorResponseSchema = z.object({
  code: errorCodeSchema,
  message: z.string(),
});
export type HttpErrorResponse = z.infer<typeof httpErrorResponseSchema>;

const emailSchema = z.string().trim().max(254).pipe(z.email());

export const localSignInRequestSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1).max(LOCAL_PASSWORD_MAX_LENGTH),
});
export type LocalSignInRequest = z.infer<typeof localSignInRequestSchema>;

/**
 * `POST /api/v1/auth/sign-in`: a CIATEC account (ADR-0005). The server relays it to api.ciatec.org; the password
 * is never stored or logged.
 */
export const signInRequestSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1).max(LOCAL_PASSWORD_MAX_LENGTH),
});
export type SignInRequest = z.infer<typeof signInRequestSchema>;

/** `POST /api/v1/auth/sign-up`: creates a CIATEC account (role `PLAYER`) and signs in (ADR-0005). */
export const signUpRequestSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1).max(LOCAL_PASSWORD_MAX_LENGTH),
  displayName: z.string().trim().min(1).max(USER_DISPLAY_NAME_MAX_LENGTH),
});
export type SignUpRequest = z.infer<typeof signUpRequestSchema>;

/**
 * Password rules of api.ciatec.org (game-shared/AUTH.md): at least 8 characters, one uppercase letter and
 * one digit. The server checks them before relaying a sign-up (`422 WEAK_PASSWORD`); a UI may show them.
 */
export const CIATEC_PASSWORD_MIN_LENGTH = 8;
export function meetsCiatecPasswordPolicy(password: string): boolean {
  return (
    password.length >= CIATEC_PASSWORD_MIN_LENGTH && /\p{Lu}/u.test(password) && /\d/.test(password)
  );
}

/** Expected error codes of the sign-in, besides INTERNAL_ERROR. */
export const SIGN_IN_ERROR_CODES = [
  'INVALID_MESSAGE',
  'INVALID_CREDENTIALS',
  'GUEST_ACCOUNT_NOT_ALLOWED',
  'FORBIDDEN',
  'RATE_LIMITED',
  'IDENTITY_PROVIDER_UNAVAILABLE',
] as const satisfies readonly ErrorCode[];

/** Expected error codes of the sign-up, besides INTERNAL_ERROR. */
export const SIGN_UP_ERROR_CODES = [
  'INVALID_MESSAGE',
  'EMAIL_IN_USE',
  'WEAK_PASSWORD',
  'GUEST_ACCOUNT_NOT_ALLOWED',
  'FORBIDDEN',
  'RATE_LIMITED',
  'IDENTITY_PROVIDER_UNAVAILABLE',
] as const satisfies readonly ErrorCode[];

/** What the browser learns about the signed-in user: no e-mail and no provider subject (LGPD, ADR-0005). */
export const userProfileSchema = z.object({
  id: idSchema,
  displayName: z.string(),
  isOperator: z.boolean(),
});
export type UserProfile = z.infer<typeof userProfileSchema>;

/** Response of the sign-in and of the session query. The token travels only in the `HttpOnly` cookie. */
export const userSessionResponseSchema = z.object({
  user: userProfileSchema,
  expiresAt: isoDateTimeSchema,
});
export type UserSessionResponse = z.infer<typeof userSessionResponseSchema>;

/** Input of the `pnpm admin:create` command, which creates `local` operator accounts (ADR-0005). */
export const localUserCreateInputSchema = z.strictObject({
  email: emailSchema,
  displayName: z.string().trim().min(1).max(USER_DISPLAY_NAME_MAX_LENGTH),
  password: z.string().min(LOCAL_PASSWORD_MIN_LENGTH).max(LOCAL_PASSWORD_MAX_LENGTH),
});
export type LocalUserCreateInput = z.infer<typeof localUserCreateInputSchema>;
