import { experienceKeySchema } from '@vuoo/contracts';
import type { CatalogExperiencesResponse, CatalogRoomsResponse } from '@vuoo/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import type { CatalogViewer, PublicCatalog } from '../application/public-catalog.js';
import type { UserSessions } from '../application/user-sessions.js';
import { sendError } from './errors.js';
import { readSessionToken, type SessionCookieOptions } from './session-cookie.js';
import { SlidingWindowLimiter } from './sliding-window-limiter.js';

// Catalog (ADR-0006, ADR-0005): the experiences people can pick and the public rooms of one of them. GET routes
// outside /api/v1/admin that require a user session (ADR-0005) but change nothing, so there is no CSRF check. The
// per-IP limit runs before the session lookup. Operators also see the experiences hidden from the menu (ADR-0005).

export const CATALOG_PREFIX = '/api/v1/catalog';

/**
 * Default per IP, across both routes. At an event many phones share one IP (Wi-Fi, carrier NAT) and each one opens
 * the page once and refreshes now and then.
 */
export const DEFAULT_CATALOG_REQUESTS_PER_MINUTE = 120;
const CATALOG_WINDOW_MS = 60_000;

export interface CatalogRouteDependencies {
  publicCatalog: PublicCatalog;
  userSessions: UserSessions;
  cookies: SessionCookieOptions;
  catalogRequestsPerMinute?: number;
  now?: () => Date;
}

export function registerCatalogRoutes(app: FastifyInstance, deps: CatalogRouteDependencies): void {
  const now = deps.now ?? (() => new Date());
  const limiter = new SlidingWindowLimiter(
    deps.catalogRequestsPerMinute ?? DEFAULT_CATALOG_REQUESTS_PER_MINUTE,
    CATALOG_WINDOW_MS,
  );

  /** `true` when the request was refused; the answer already went to `reply`. */
  function refuseWhenLimited(request: FastifyRequest, reply: FastifyReply): boolean {
    // The list depends on the cookie (operators) and on the moment: nothing here is cacheable.
    void reply.header('cache-control', 'no-store');
    const limit = limiter.hit(`ip:${request.ip}`, now().getTime());
    if (limit.allowed) return false;
    void reply.header('retry-after', Math.ceil(limit.retryAfterMs / 1000));
    void sendError(reply, 429, 'RATE_LIMITED');
    return true;
  }

  /** `undefined` without a valid session (ADR-0005): the caller answers 401. */
  async function viewerOf(request: FastifyRequest): Promise<CatalogViewer | undefined> {
    const token = readSessionToken(request, deps.cookies);
    const session = token ? await deps.userSessions.authenticate(token) : undefined;
    return session ? { isOperator: session.user.isOperator } : undefined;
  }

  app.get(`${CATALOG_PREFIX}/experiences`, async (request, reply) => {
    if (refuseWhenLimited(request, reply)) return reply;
    const viewer = await viewerOf(request);
    if (!viewer) return sendError(reply, 401, 'UNAUTHENTICATED');
    const body: CatalogExperiencesResponse = {
      experiences: deps.publicCatalog.listExperiences(viewer),
    };
    return reply.send(body);
  });

  app.get<{ Params: { key: string } }>(
    `${CATALOG_PREFIX}/experiences/:key/rooms`,
    async (request, reply) => {
      if (refuseWhenLimited(request, reply)) return reply;
      const viewer = await viewerOf(request);
      if (!viewer) return sendError(reply, 401, 'UNAUTHENTICATED');
      // A malformed key does not exist, as does a hidden one for a non-operator: the same answer for all three.
      const key = experienceKeySchema.safeParse(request.params.key);
      if (!key.success) return sendError(reply, 404, 'EXPERIENCE_NOT_FOUND');

      const result = await deps.publicCatalog.listRooms(key.data, viewer);
      if (!result.ok) return sendError(reply, 404, result.code);
      const body: CatalogRoomsResponse = { rooms: result.rooms };
      return reply.send(body);
    },
  );
}
