import {
  createRoomRequestSchema,
  idSchema,
  type ExperienceListResponse,
  type RoomJoinLinkResponse,
  type RoomHostActionsResponse,
  type RoomListResponse,
  type RoomSummary,
  updateRoomRequestSchema,
} from '@vuoo/contracts';
import type { RoomId } from '@vuoo/domain';
import {
  describeExperienceConfig,
  roomHostActions,
  type ExperienceRegistry,
} from '@vuoo/experience-sdk';
import type { FastifyInstance } from 'fastify';

import { buildJoinUrl } from '../application/join-link.js';
import type { RoomCreation } from '../application/room-creation.js';
import type { RoomQueries, RoomRecord } from '../application/rooms.js';
import { getSessionUser } from './admin-scope.js';
import { sendError } from './errors.js';

// Rooms of the authenticated administrator (ADR-0003). Protected routes: register in registerAdminScope.

export interface RoomRouteDependencies {
  rooms: RoomQueries;
  roomCreation: RoomCreation;
  experiences: ExperienceRegistry;
  /** Base of the Controller app for the join URL. */
  publicControllerUrl: string;
}

export const toRoomSummary = (room: RoomRecord): RoomSummary => ({
  id: room.id,
  publicCode: room.status === 'ARCHIVED' ? null : room.publicCode,
  name: room.name,
  status: room.status,
  experienceKey: room.experienceKey,
  locale: room.locale,
  maxParticipants: room.maxParticipants,
  visibility: room.visibility,
  createdAt: room.createdAt.toISOString(),
});

type RoomParams = { Params: { roomId: string } };

export function registerRoomRoutes(scope: FastifyInstance, deps: RoomRouteDependencies): void {
  scope.get('/experiences', (_request, reply) => {
    const body: ExperienceListResponse = {
      experiences: deps.experiences.keys().flatMap((key) => {
        const definition = deps.experiences.get(key);
        if (!definition) return [];
        const { name, locales, catalog, presentation, hostActions } = definition.manifest;
        return [
          {
            key,
            name,
            titleKey: catalog.title,
            descriptionKey: catalog.description,
            locales,
            players: catalog.players,
            presentation,
            hostActions: hostActions ?? [],
            configurationSchema: describeExperienceConfig(definition),
          },
        ];
      }),
    };
    return reply.send(body);
  });

  scope.post('/rooms', { bodyLimit: 16_384 }, async (request, reply) => {
    const input = createRoomRequestSchema.safeParse(request.body);
    if (!input.success) return sendError(reply, 400, 'INVALID_MESSAGE');

    const result = await deps.roomCreation.createRoom(getSessionUser(request).id, input.data);
    if (!result.ok) {
      request.log.info({ code: result.code }, 'room creation refused');
      // The limits of ADR-0006: 409 while 3 rooms are open, 429 with the time the oldest creation leaves the window.
      if (result.code === 'OPEN_ROOM_LIMIT_REACHED') return sendError(reply, 409, result.code);
      if (result.code === 'ROOM_CREATION_LIMIT_REACHED') {
        void reply.header('retry-after', Math.max(1, Math.ceil(result.retryAfterMs / 1000)));
        return sendError(reply, 429, result.code);
      }
      return sendError(reply, 400, result.code);
    }
    request.log.info({ roomId: result.room.id }, 'room created');
    return reply.code(201).send(toRoomSummary(result.room));
  });

  scope.get('/rooms', async (request, reply) => {
    const rooms = await deps.rooms.listRooms(getSessionUser(request).id);
    const body: RoomListResponse = { rooms: rooms.map(toRoomSummary) };
    return reply.send(body);
  });

  scope.get<RoomParams>('/rooms/:roomId', async (request, reply) => {
    // Malformed id does not exist: same response as a nonexistent room or another administrator's room.
    const roomId = idSchema.safeParse(request.params.roomId);
    if (!roomId.success) return sendError(reply, 404, 'ROOM_NOT_FOUND');

    const result = await deps.rooms.getRoom(getSessionUser(request).id, roomId.data as RoomId);
    if (!result.ok) return sendError(reply, 404, result.code);
    return reply.send(toRoomSummary(result.room));
  });

  /**
   * The game's host actions for this room (ADR-0020): an action with a choice carries the options of the room's own
   * configuration, which the game derives on the server. Only the owner sees them, like the room.
   */
  scope.get<RoomParams>('/rooms/:roomId/host-actions', async (request, reply) => {
    const roomId = idSchema.safeParse(request.params.roomId);
    if (!roomId.success) return sendError(reply, 404, 'ROOM_NOT_FOUND');

    const result = await deps.rooms.getRoom(getSessionUser(request).id, roomId.data as RoomId);
    if (!result.ok) return sendError(reply, 404, result.code);
    const definition = deps.experiences.get(result.room.experienceKey);
    const body: RoomHostActionsResponse = {
      hostActions: definition ? roomHostActions(definition, result.room.experienceConfig) : [],
    };
    return reply.send(body);
  });

  /** The owner makes the room public or private; nothing else about a room is editable (ADR-0006). */
  scope.patch<RoomParams>('/rooms/:roomId', { bodyLimit: 1024 }, async (request, reply) => {
    const roomId = idSchema.safeParse(request.params.roomId);
    if (!roomId.success) return sendError(reply, 404, 'ROOM_NOT_FOUND');
    const body = updateRoomRequestSchema.safeParse(request.body);
    if (!body.success) return sendError(reply, 400, 'INVALID_MESSAGE');

    const result = await deps.rooms.setVisibility(
      getSessionUser(request).id,
      roomId.data as RoomId,
      body.data.visibility,
    );
    if (!result.ok) {
      return sendError(reply, result.code === 'ROOM_NOT_FOUND' ? 404 : 409, result.code);
    }
    request.log.info(
      { roomId: result.room.id, visibility: result.room.visibility },
      'room visibility',
    );
    return reply.send(toRoomSummary(result.room));
  });

  /** Join URL for the QR Code: only the public code, never a credential. */
  scope.get<RoomParams>('/rooms/:roomId/join-link', async (request, reply) => {
    const roomId = idSchema.safeParse(request.params.roomId);
    if (!roomId.success) return sendError(reply, 404, 'ROOM_NOT_FOUND');

    const result = await deps.rooms.getRoom(getSessionUser(request).id, roomId.data as RoomId);
    if (!result.ok) return sendError(reply, 404, result.code);
    // An archived room released the code (ADR-0006), which may already lead to another administrator's room.
    if (result.room.status === 'ARCHIVED') return sendError(reply, 409, 'ROOM_NOT_OPEN');
    const { publicCode } = result.room;
    const body: RoomJoinLinkResponse = {
      publicCode,
      joinUrl: buildJoinUrl(deps.publicControllerUrl, publicCode),
    };
    return reply.send(body);
  });
}
