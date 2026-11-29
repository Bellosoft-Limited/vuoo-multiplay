import {
  idSchema,
  type RoomOperationResponse,
  type RoomSessionStartedResponse,
  type RoomSessionSummary,
} from '@vuoo/contracts';
import type { UserId, RoomId } from '@vuoo/domain';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import type {
  RoomChanged,
  RoomLifecycle,
  RoomSessionChanged,
  RoomSessionRecord,
} from '../application/room-lifecycle.js';
import { getSessionUser } from './admin-scope.js';
import { sendError } from './errors.js';
import { toRoomSummary } from './rooms.js';

// Open, end, restart and archive a room. The Display is paired with a code (display-pairing.ts).
// Protected routes: register in registerAdminScope. No body: the room comes from the path, the owner from the session.

export interface RoomLifecycleRouteDependencies {
  roomLifecycle: RoomLifecycle;
}

type RoomParams = { Params: { roomId: string } };

const toSessionSummary = (session: RoomSessionRecord): RoomSessionSummary => ({
  id: session.id,
  sequenceNumber: session.sequenceNumber,
  status: session.status,
  openedAt: session.openedAt?.toISOString() ?? null,
});

const STATUS_BY_CODE = {
  ROOM_NOT_FOUND: 404,
  INVALID_STATE_TRANSITION: 409,
  OPEN_ROOM_LIMIT_REACHED: 409,
} as const;

export function registerRoomLifecycleRoutes(
  scope: FastifyInstance,
  deps: RoomLifecycleRouteDependencies,
): void {
  /** Malformed id responds like a nonexistent room (ADR-0003). */
  function target(request: FastifyRequest<RoomParams>) {
    const roomId = idSchema.safeParse(request.params.roomId);
    return roomId.success
      ? { administratorId: getSessionUser(request).id, roomId: roomId.data as RoomId }
      : undefined;
  }

  function withSession(action: 'open' | 'restart') {
    return async (request: FastifyRequest<RoomParams>, reply: FastifyReply) => {
      const ids = target(request);
      if (!ids) return sendError(reply, 404, 'ROOM_NOT_FOUND');
      const result: RoomSessionChanged = await deps.roomLifecycle[action](
        ids.administratorId,
        ids.roomId,
      );
      if (!result.ok) return sendError(reply, STATUS_BY_CODE[result.code], result.code);
      logAction(request, action, ids.administratorId, ids.roomId, result.session.id);
      const body: RoomSessionStartedResponse = {
        room: toRoomSummary(result.room),
        session: toSessionSummary(result.session),
      };
      return reply.send(body);
    };
  }

  function withoutSession(action: 'close' | 'archive') {
    return async (request: FastifyRequest<RoomParams>, reply: FastifyReply) => {
      const ids = target(request);
      if (!ids) return sendError(reply, 404, 'ROOM_NOT_FOUND');
      const result: RoomChanged = await deps.roomLifecycle[action](ids.administratorId, ids.roomId);
      if (!result.ok) return sendError(reply, STATUS_BY_CODE[result.code], result.code);
      logAction(request, action, ids.administratorId, ids.roomId);
      const body: RoomOperationResponse = { room: toRoomSummary(result.room) };
      return reply.send(body);
    };
  }

  scope.post<RoomParams>('/rooms/:roomId/open', withSession('open'));
  scope.post<RoomParams>('/rooms/:roomId/restart', withSession('restart'));
  scope.post<RoomParams>('/rooms/:roomId/close', withoutSession('close'));
  scope.post<RoomParams>('/rooms/:roomId/archive', withoutSession('archive'));
}

function logAction(
  request: FastifyRequest,
  action: string,
  administratorId: UserId,
  roomId: RoomId,
  roomSessionId?: string,
): void {
  request.log.info({ action, administratorId, roomId, roomSessionId }, 'room operation');
}
