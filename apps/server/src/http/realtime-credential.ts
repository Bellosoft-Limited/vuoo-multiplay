import { idSchema, type AdminRealtimeCredentialResponse } from '@vuoo/contracts';
import type { RoomId } from '@vuoo/domain';
import type { FastifyInstance } from 'fastify';

import type { AdminRealtimeCredentials } from '../application/admin-realtime-credential.js';
import { getSessionUser } from './admin-scope.js';
import { sendError } from './errors.js';

// Admin credential for realtime (ADR-0004). Protected route: register in
// registerAdminScope (session and origin checked before). The owner comes from the session, the room from the path.

export interface RealtimeCredentialRouteDependencies {
  adminRealtimeCredentials: AdminRealtimeCredentials;
}

const STATUS_BY_CODE = { ROOM_NOT_FOUND: 404, ROOM_NOT_OPEN: 409 } as const;

export function registerRealtimeCredentialRoute(
  scope: FastifyInstance,
  deps: RealtimeCredentialRouteDependencies,
): void {
  scope.post<{ Params: { roomId: string } }>(
    '/rooms/:roomId/realtime-credential',
    async (request, reply) => {
      // Malformed id responds like a nonexistent room (ADR-0003).
      const roomId = idSchema.safeParse(request.params.roomId);
      if (!roomId.success) return sendError(reply, 404, 'ROOM_NOT_FOUND');
      const administratorId = getSessionUser(request).id;
      const result = await deps.adminRealtimeCredentials.issue(
        administratorId,
        roomId.data as RoomId,
      );
      if (!result.ok) return sendError(reply, STATUS_BY_CODE[result.code], result.code);
      request.log.info(
        {
          action: 'issueAdminRealtimeCredential',
          administratorId,
          roomId: roomId.data,
          roomSessionId: result.roomSessionId,
        },
        'room operation',
      );
      const body: AdminRealtimeCredentialResponse = {
        credential: result.credential,
        expiresAt: result.expiresAt.toISOString(),
      };
      return reply.header('cache-control', 'no-store').send(body);
    },
  );
}
