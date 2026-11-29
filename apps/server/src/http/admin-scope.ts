import type { FastifyInstance, FastifyRequest } from 'fastify';

import type { AuthenticatedUser, UserSessions } from '../application/user-sessions.js';
import { sendError } from './errors.js';
import { originGuard, type OriginPolicy } from './origin-check.js';
import {
  clearSessionCookie,
  readSessionToken,
  type SessionCookieOptions,
} from './session-cookie.js';

// Scope of administrative operations (ADR-0005): every route registered here
// requires a valid session, checked before body parsing and the handler.

export const ADMIN_PREFIX = '/api/v1/admin';

export interface AdminScopeDependencies {
  userSessions: UserSessions;
  cookies: SessionCookieOptions;
  origins: OriginPolicy;
}

const sessions = new WeakMap<FastifyRequest, AuthenticatedUser>();

export function registerAdminScope(
  app: FastifyInstance,
  deps: AdminScopeDependencies,
  register: (scope: FastifyInstance) => void,
): void {
  void app.register(
    (scope, _options, done) => {
      scope.addHook('onRequest', originGuard(deps.origins));
      scope.addHook('onRequest', async (request, reply) => {
        const token = readSessionToken(request, deps.cookies);
        const session = token ? await deps.userSessions.authenticate(token) : undefined;
        if (!session) {
          if (token) clearSessionCookie(reply, deps.cookies);
          return sendError(reply, 401, 'UNAUTHENTICATED');
        }
        sessions.set(request, session);
      });
      // Unknown route under the prefix also goes through the session: without it, 401 like the
      // existing routes, so as not to reveal which administrative operations exist.
      scope.setNotFoundHandler((_request, reply) => sendError(reply, 404, 'INVALID_MESSAGE'));
      register(scope);
      done();
    },
    { prefix: ADMIN_PREFIX },
  );
}

/** Session authenticated by the scope. Throws if the route was not registered in `registerAdminScope`. */
export function getUserSession(request: FastifyRequest): AuthenticatedUser {
  const session = sessions.get(request);
  if (!session) throw new Error('Administrative route registered outside registerAdminScope');
  return session;
}

/**
 * Signed-in user, owner of the rooms the route may touch (ADR-0003); the identity comes from the session,
 * never from a client parameter.
 */
export function getSessionUser(request: FastifyRequest): AuthenticatedUser['user'] {
  return getUserSession(request).user;
}
