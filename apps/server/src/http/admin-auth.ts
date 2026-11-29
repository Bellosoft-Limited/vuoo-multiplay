import { localSignInRequestSchema, type UserSessionResponse } from '@vuoo/contracts';
import { normalizeEmail } from '@vuoo/domain';
import type { FastifyInstance, FastifyReply } from 'fastify';

import type { LocalSignIn } from '../application/local-sign-in.js';
import type { AuthenticatedUser, UserSessions } from '../application/user-sessions.js';
import { getUserSession } from './admin-scope.js';
import { registerAuthRoutes, type AuthRouteDependencies } from './auth.js';
import { clientGroup } from './client-group.js';
import { sendError } from './errors.js';
import { originGuard, type OriginPolicy } from './origin-check.js';
import {
  clearSessionCookie,
  readSessionToken,
  setSessionCookie,
  type SessionCookieOptions,
} from './session-cookie.js';
import { SlidingWindowLimiter } from './sliding-window-limiter.js';

// Sign-in with the `local` provider, sign-out and session routes (ADR-0005). Sign-in
// and sign-out are public. The paths stay under /api/v1/admin/auth until the web app moves them to
// /api/v1/auth. The `ciatec` sign-in and sign-up (auth.ts) are registered here
// so that both providers count against the same attempt limit.

/**
 * ADR-0005: 5 attempts per minute per IP and per e-mail from that IP, across both providers. The e-mail is also
 * capped across all addresses at a higher value: a stranger on another address cannot lock a host out with 5 wrong
 * passwords, while distributed guessing still meets a ceiling.
 */
const LOGIN_ATTEMPTS_PER_WINDOW = 5;
const LOGIN_ATTEMPTS_PER_EMAIL_PER_WINDOW = 30;
const LOGIN_WINDOW_MS = 60_000;

export interface AdminAuthRouteDependencies extends AuthRouteDependencies {
  localSignIn: LocalSignIn;
  userSessions: UserSessions;
  cookies: SessionCookieOptions;
  origins: OriginPolicy;
  now?: () => Date;
}

const toResponse = (session: AuthenticatedUser): UserSessionResponse => ({
  user: session.user,
  expiresAt: session.expiresAt.toISOString(),
});

export function registerAdminAuthRoutes(
  app: FastifyInstance,
  deps: AdminAuthRouteDependencies,
): void {
  const now = deps.now ?? (() => new Date());
  const limiter = new SlidingWindowLimiter(LOGIN_ATTEMPTS_PER_WINDOW, LOGIN_WINDOW_MS);
  const emailLimiter = new SlidingWindowLimiter(
    LOGIN_ATTEMPTS_PER_EMAIL_PER_WINDOW,
    LOGIN_WINDOW_MS,
  );

  function rateLimited(reply: FastifyReply, key: string): boolean {
    const result = limiter.hit(key, now().getTime());
    if (result.allowed) return false;
    void reply.header('retry-after', Math.ceil(result.retryAfterMs / 1000));
    return true;
  }

  function emailRateLimited(reply: FastifyReply, email: string, address: string): boolean {
    if (rateLimited(reply, `email:${email}|${clientGroup(address)}`)) return true;
    const result = emailLimiter.hit(email, now().getTime());
    if (result.allowed) return false;
    void reply.header('retry-after', Math.ceil(result.retryAfterMs / 1000));
    return true;
  }

  // Login and logout also check the origin: they prevent login CSRF and forced logout from another site.
  const onRequest = originGuard(deps.origins);
  registerAuthRoutes(app, { ...deps, now }, { rateLimited, emailRateLimited, onRequest });

  app.post('/api/v1/admin/auth/login', { bodyLimit: 4096, onRequest }, async (request, reply) => {
    if (rateLimited(reply, `ip:${clientGroup(request.ip)}`))
      return sendError(reply, 429, 'RATE_LIMITED');

    const body = localSignInRequestSchema.safeParse(request.body);
    if (!body.success) return sendError(reply, 400, 'INVALID_MESSAGE');
    if (emailRateLimited(reply, normalizeEmail(body.data.email), request.ip)) {
      return sendError(reply, 429, 'RATE_LIMITED');
    }

    const result = await deps.localSignIn.signIn(body.data.email, body.data.password);
    if (!result.ok) {
      request.log.info({ provider: 'local' }, 'sign-in refused');
      return sendError(reply, 401, 'UNAUTHENTICATED');
    }

    request.log.info({ provider: 'local', userId: result.user.id }, 'sign-in');
    setSessionCookie(reply, result.token, result.expiresAt, now(), deps.cookies);
    return reply.send(toResponse(result));
  });

  app.post('/api/v1/admin/auth/logout', { onRequest }, async (request, reply) => {
    const token = readSessionToken(request, deps.cookies);
    if (token) await deps.userSessions.end(token);
    clearSessionCookie(reply, deps.cookies);
    return reply.code(204).send();
  });
}

/** Protected route: register inside `registerAdminScope`. */
export function registerAdminSessionRoute(scope: FastifyInstance): void {
  scope.get('/auth/session', (request, reply) => reply.send(toResponse(getUserSession(request))));
}
