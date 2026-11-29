import Fastify, { type FastifyError, type FastifyServerOptions } from 'fastify';
import {
  registerAdminAuthRoutes,
  registerAdminSessionRoute,
  type AdminAuthRouteDependencies,
} from './http/admin-auth.js';
import { registerAdminScope } from './http/admin-scope.js';
import { registerCatalogRoutes, type CatalogRouteDependencies } from './http/catalog.js';
import {
  registerDisplayPairingCodeRoute,
  registerDisplayPairRoute,
  type DisplayPairingRouteDependencies,
} from './http/display-pairing.js';
import { sendError } from './http/errors.js';
import {
  registerExperienceControlRoutes,
  type ExperienceControlRouteDependencies,
} from './http/experience-control.js';
import { registerHealthRoute, type HealthDependencies } from './http/health.js';
import {
  registerParticipantJoinRoute,
  type ParticipantJoinRouteDependencies,
} from './http/participant-join.js';
import {
  registerRoomLifecycleRoutes,
  type RoomLifecycleRouteDependencies,
} from './http/room-lifecycle.js';
import {
  registerRealtimeCredentialRoute,
  type RealtimeCredentialRouteDependencies,
} from './http/realtime-credential.js';
import { createStaticHandler, type StaticApps } from './http/static-apps.js';
import { registerRoomRoutes, type RoomRouteDependencies } from './http/rooms.js';

export type AppDependencies = HealthDependencies &
  AdminAuthRouteDependencies &
  RoomRouteDependencies &
  CatalogRouteDependencies &
  RoomLifecycleRouteDependencies &
  ExperienceControlRouteDependencies &
  ParticipantJoinRouteDependencies &
  DisplayPairingRouteDependencies &
  RealtimeCredentialRouteDependencies & {
    /** Built web apps served by this process (production image); absent in development. */
    staticApps?: StaticApps | undefined;
  };

export function buildApp(deps: AppDependencies, options: FastifyServerOptions = {}) {
  const app = Fastify(options);

  // Errors outside the routes (malformed JSON, large body, Content-Type) and unexpected failures
  // responses are {code, message}, without internal details (docs/stack.md §6.2).
  app.setErrorHandler((error: FastifyError, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 400 && status < 500) return sendError(reply, status, 'INVALID_MESSAGE');
    request.log.error({ err: error }, 'unhandled error');
    return sendError(reply, 500, 'INTERNAL_ERROR');
  });

  const serveStatic = deps.staticApps ? createStaticHandler(deps.staticApps) : undefined;
  app.setNotFoundHandler(async (request, reply) => {
    if (serveStatic && (await serveStatic(request, reply))) return reply;
    return sendError(reply, 404, 'INVALID_MESSAGE');
  });

  registerHealthRoute(app, deps);
  registerAdminAuthRoutes(app, deps);
  registerParticipantJoinRoute(app, deps);
  registerDisplayPairRoute(app, deps);
  registerCatalogRoutes(app, deps);
  // Every new administrative route goes here.
  registerAdminScope(app, deps, (scope) => {
    registerAdminSessionRoute(scope);
    registerRoomRoutes(scope, deps);
    registerRoomLifecycleRoutes(scope, deps);
    registerExperienceControlRoutes(scope, deps);
    registerDisplayPairingCodeRoute(scope, deps);
    registerRealtimeCredentialRoute(scope, deps);
  });
  return app;
}
