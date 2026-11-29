import {
  signInRequestSchema,
  signUpRequestSchema,
  type ErrorCode,
  type UserSessionResponse,
} from '@vuoo/contracts';
import { normalizeEmail } from '@vuoo/domain';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import type {
  CiatecSignIn,
  CiatecSignInErrorCode,
  CiatecSignInResult,
} from '../application/ciatec-sign-in.js';
import type { AuthenticatedUser } from '../application/user-sessions.js';
import { clientGroup } from './client-group.js';
import { sendError } from './errors.js';
import type { originGuard } from './origin-check.js';
import { setSessionCookie, type SessionCookieOptions } from './session-cookie.js';

// Sign-in and sign-up with a CIATEC account, relayed to api.ciatec.org (ADR-0005). Public routes
// with origin check. The session afterwards is the same as the `local` provider's (ADR-0005): the cookie
// carries our own token; no CIATEC token or password reaches the browser or the logs.

export interface AuthRouteDependencies {
  ciatecSignIn: CiatecSignIn;
  cookies: SessionCookieOptions;
}

const ERROR_STATUS = {
  INVALID_CREDENTIALS: [401, 'INVALID_CREDENTIALS'],
  EMAIL_IN_USE: [409, 'EMAIL_IN_USE'],
  WEAK_PASSWORD: [422, 'WEAK_PASSWORD'],
  GUEST_ACCOUNT_NOT_ALLOWED: [403, 'GUEST_ACCOUNT_NOT_ALLOWED'],
  USER_DISABLED: [403, 'FORBIDDEN'],
  IDENTITY_PROVIDER_UNAVAILABLE: [503, 'IDENTITY_PROVIDER_UNAVAILABLE'],
} as const satisfies Record<CiatecSignInErrorCode, readonly [number, ErrorCode]>;

const toResponse = (session: AuthenticatedUser): UserSessionResponse => ({
  user: session.user,
  expiresAt: session.expiresAt.toISOString(),
});

/** The sign-in attempt limit shared with the `local` provider (ADR-0005); `true` when refused. */
export type SignInRateLimit = (reply: FastifyReply, key: string) => boolean;

/** Attempts against one e-mail, from one address and from all together (ADR-0005); `true` when refused. */
export type EmailRateLimit = (reply: FastifyReply, email: string, address: string) => boolean;

export function registerAuthRoutes(
  app: FastifyInstance,
  deps: AuthRouteDependencies & { now: () => Date },
  limits: {
    rateLimited: SignInRateLimit;
    emailRateLimited: EmailRateLimit;
    onRequest: ReturnType<typeof originGuard>;
  },
): void {
  const { rateLimited, emailRateLimited, onRequest } = limits;

  async function reply(
    request: FastifyRequest,
    response: FastifyReply,
    action: 'sign-in' | 'sign-up',
    result: CiatecSignInResult,
    successStatus: number,
  ) {
    if (!result.ok) {
      request.log.info({ provider: 'ciatec', code: result.code }, `${action} refused`);
      const [status, code] = ERROR_STATUS[result.code];
      if (status === 503) void response.header('retry-after', 30);
      return sendError(response, status, code);
    }
    request.log.info({ provider: 'ciatec', userId: result.user.id }, action);
    setSessionCookie(response, result.token, result.expiresAt, deps.now(), deps.cookies);
    return response.code(successStatus).send(toResponse(result));
  }

  app.post('/api/v1/auth/sign-in', { bodyLimit: 4096, onRequest }, async (request, response) => {
    if (rateLimited(response, `ip:${clientGroup(request.ip)}`))
      return sendError(response, 429, 'RATE_LIMITED');
    const body = signInRequestSchema.safeParse(request.body);
    if (!body.success) return sendError(response, 400, 'INVALID_MESSAGE');
    if (emailRateLimited(response, normalizeEmail(body.data.email), request.ip)) {
      return sendError(response, 429, 'RATE_LIMITED');
    }
    const result = await deps.ciatecSignIn.signIn(body.data.email, body.data.password);
    return reply(request, response, 'sign-in', result, 200);
  });

  app.post('/api/v1/auth/sign-up', { bodyLimit: 4096, onRequest }, async (request, response) => {
    if (rateLimited(response, `ip:${clientGroup(request.ip)}`))
      return sendError(response, 429, 'RATE_LIMITED');
    const body = signUpRequestSchema.safeParse(request.body);
    if (!body.success) return sendError(response, 400, 'INVALID_MESSAGE');
    if (emailRateLimited(response, normalizeEmail(body.data.email), request.ip)) {
      return sendError(response, 429, 'RATE_LIMITED');
    }
    const result = await deps.ciatecSignIn.signUp(body.data);
    return reply(request, response, 'sign-up', result, 201);
  });
}
