import { participantJoinRequestSchema, type ParticipantJoinResponse } from '@vuoo/contracts';
import type { FastifyInstance } from 'fastify';

import type { ParticipantJoin } from '../application/participant-join.js';
import type { UserSessions } from '../application/user-sessions.js';
import { sendError } from './errors.js';
import { isTrustedOrigin, type OriginPolicy } from './origin-check.js';
import { readSessionToken, type SessionCookieOptions } from './session-cookie.js';
import { SlidingWindowLimiter } from './sliding-window-limiter.js';

// Participant join through the Controller (docs/realtime-protocol.md §6.1). Public route, outside /api/v1/admin; the
// protection is the per-IP limit. A valid session cookie is read for one purpose (ADR-0008): when it belongs
// to the room owner, the credential also carries host rights. It is read only from a trusted origin, so a foreign
// page cannot make the owner's browser join; from anywhere else the join is an ordinary one. An absent, expired or
// invalid session is never an error here.

export const PARTICIPANT_JOIN_PATH = '/api/v1/rooms/join';

/** Default per IP. At an event many phones go out through the same IP (Wi-Fi, carrier NAT). */
export const DEFAULT_JOIN_ATTEMPTS_PER_MINUTE = 30;
const JOIN_WINDOW_MS = 60_000;

export interface ParticipantJoinRouteDependencies {
  participantJoin: ParticipantJoin;
  userSessions: Pick<UserSessions, 'authenticate'>;
  cookies: SessionCookieOptions;
  origins: OriginPolicy;
  joinAttemptsPerMinute?: number;
  now?: () => Date;
}

const STATUS_BY_CODE = {
  INVALID_NICKNAME: 400,
  ROOM_NOT_FOUND: 404,
  ROOM_NOT_OPEN: 409,
  ROOM_FULL: 409,
} as const;

export function registerParticipantJoinRoute(
  app: FastifyInstance,
  deps: ParticipantJoinRouteDependencies,
): void {
  const now = deps.now ?? (() => new Date());
  const limiter = new SlidingWindowLimiter(
    deps.joinAttemptsPerMinute ?? DEFAULT_JOIN_ATTEMPTS_PER_MINUTE,
    JOIN_WINDOW_MS,
  );

  app.post(PARTICIPANT_JOIN_PATH, { bodyLimit: 2048 }, async (request, reply) => {
    // The success response carries the credential; no response from this route goes to cache.
    void reply.header('cache-control', 'no-store');
    const limit = limiter.hit(`ip:${request.ip}`, now().getTime());
    if (!limit.allowed) {
      void reply.header('retry-after', Math.ceil(limit.retryAfterMs / 1000));
      return sendError(reply, 429, 'RATE_LIMITED');
    }

    const body = participantJoinRequestSchema.safeParse(request.body);
    if (!body.success) return sendError(reply, 400, 'INVALID_MESSAGE');

    const token = isTrustedOrigin(request, deps.origins)
      ? readSessionToken(request, deps.cookies)
      : undefined;
    const session = token ? await deps.userSessions.authenticate(token) : undefined;
    const result = await deps.participantJoin.join(
      body.data.publicCode,
      body.data.nickname,
      session ? { userId: session.user.id } : undefined,
    );
    if (!result.ok) {
      const code = result.code === 'INVALID_NICKNAME' ? 'INVALID_MESSAGE' : result.code;
      request.log.info({ code }, 'participant join refused');
      return sendError(reply, STATUS_BY_CODE[result.code], code);
    }

    // No nickname or credential in the log: identifiers only (LGPD; invariant 6).
    request.log.info(
      {
        participantId: result.participantId,
        roomSessionId: result.roomSessionId,
        isHost: result.isHost,
      },
      'participant join',
    );
    const response: ParticipantJoinResponse = {
      participantId: result.participantId,
      nickname: result.nickname,
      credential: result.credential,
      locale: result.locale,
    };
    return reply.code(201).send(response);
  });
}
