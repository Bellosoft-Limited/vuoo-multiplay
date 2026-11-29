import {
  EXPERIENCE_ACTIONS,
  idSchema,
  type ErrorCode,
  type ExperienceAction,
  type ExperienceControlResponse,
} from '@vuoo/contracts';
import type { RoomId } from '@vuoo/domain';
import type { FastifyInstance } from 'fastify';

import type { ExperienceControl } from '../application/experience-control.js';
import { getSessionUser } from './admin-scope.js';
import { sendError } from './errors.js';

// Lifecycle of the experience of the active session (ADR-0008). Protected routes: register in
// registerAdminScope. No body: the room comes from the path, and the owner from the administrator's session.

export interface ExperienceControlRouteDependencies {
  experienceControl: ExperienceControl;
}

const STATUS_BY_CODE = {
  ROOM_NOT_FOUND: 404,
  ROOM_NOT_OPEN: 409,
  INVALID_STATE_TRANSITION: 409,
  DISPLAY_NOT_CONNECTED: 409,
  EXPERIENCE_TIMEOUT: 504,
  EXPERIENCE_INTERNAL_ERROR: 502,
} as const satisfies Partial<Record<ErrorCode, number>>;

export function registerExperienceControlRoutes(
  scope: FastifyInstance,
  deps: ExperienceControlRouteDependencies,
): void {
  for (const action of EXPERIENCE_ACTIONS satisfies readonly ExperienceAction[]) {
    scope.post<{ Params: { roomId: string } }>(
      `/rooms/:roomId/experience/${action}`,
      async (request, reply) => {
        // Malformed id responds like a nonexistent room (ADR-0003).
        const roomId = idSchema.safeParse(request.params.roomId);
        if (!roomId.success) return sendError(reply, 404, 'ROOM_NOT_FOUND');
        const administratorId = getSessionUser(request).id;
        const result = await deps.experienceControl.execute(
          administratorId,
          roomId.data as RoomId,
          action,
        );
        if (!result.ok) return sendError(reply, STATUS_BY_CODE[result.code], result.code);
        request.log.info(
          {
            action: `experience.${action}`,
            administratorId,
            roomId: roomId.data,
            experienceKey: result.experience.key,
            status: result.experience.status,
          },
          'experience operation',
        );
        const body: ExperienceControlResponse = { experience: result.experience };
        return reply.send(body);
      },
    );
  }
}
