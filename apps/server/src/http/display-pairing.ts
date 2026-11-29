import {
  displayPairRequestSchema,
  idSchema,
  type DisplayPairingCodeResponse,
  type DisplayPairResponse,
} from '@vuoo/contracts';
import type { RoomId } from '@vuoo/domain';
import type { FastifyInstance } from 'fastify';

import type { DisplayPairing } from '../application/display-pairing.js';
import { clientGroup } from './client-group.js';
import { getSessionUser } from './admin-scope.js';
import { sendError } from './errors.js';
import { SlidingWindowLimiter } from './sliding-window-limiter.js';

// Display pairing (ADR-0008, docs/realtime-protocol.md §6.2). Two routes with different protections:
// - `POST /api/v1/admin/rooms/:roomId/pairing-code`: the owner (session and origin checked by the admin scope) asks
//   for a one-time code. The room is read with the `created_by` filter (ADR-0003). Limited per user.
// - `POST /api/v1/display/pair`: the big screen exchanges the code for its credential. Public, so the code itself is
//   the barrier: only the attempts that fail are counted, per IP (an IPv6 address by its /64 prefix), so a guesser is stopped while any number of
//   correct pairings from the same Wi-Fi go through. The code space (31^6, about 887 million) and the 5-minute life
//   of a code make guessing hopeless at this rate.
// Neither response is cached, and neither the code nor the credential reaches a log line.

export const DISPLAY_PAIR_PATH = '/api/v1/display/pair';

/** Codes a user may ask for, per minute: enough to retry, not to farm codes. */
export const DEFAULT_PAIRING_CODES_PER_USER_PER_MINUTE = 10;
/** Wrong, expired or reused codes per IP per minute. */
export const DEFAULT_PAIRING_FAILURES_PER_IP_PER_MINUTE = 10;
const WINDOW_MS = 60_000;

export interface DisplayPairingRouteDependencies {
  displayPairing: DisplayPairing;
  pairingCodesPerUserPerMinute?: number;
  pairingFailuresPerIpPerMinute?: number;
  now?: () => Date;
}

const ISSUE_STATUS = { ROOM_NOT_FOUND: 404, ROOM_NOT_OPEN: 409, DISPLAY_NOT_USED: 409 } as const;
const REDEEM_STATUS = { PAIRING_CODE_INVALID: 404, PAIRING_CODE_EXPIRED: 410 } as const;

function noStore(reply: { header: (name: string, value: string) => unknown }): void {
  void reply.header('cache-control', 'no-store');
}

/** Owner side, registered inside `registerAdminScope`. */
export function registerDisplayPairingCodeRoute(
  scope: FastifyInstance,
  deps: DisplayPairingRouteDependencies,
): void {
  const now = deps.now ?? (() => new Date());
  const limiter = new SlidingWindowLimiter(
    deps.pairingCodesPerUserPerMinute ?? DEFAULT_PAIRING_CODES_PER_USER_PER_MINUTE,
    WINDOW_MS,
  );

  scope.post<{ Params: { roomId: string } }>(
    '/rooms/:roomId/pairing-code',
    async (request, reply) => {
      noStore(reply);
      const administratorId = getSessionUser(request).id;
      const limit = limiter.hit(`user:${administratorId}`, now().getTime());
      if (!limit.allowed) {
        void reply.header('retry-after', Math.ceil(limit.retryAfterMs / 1000));
        return sendError(reply, 429, 'RATE_LIMITED');
      }
      // Malformed id responds like a nonexistent room (ADR-0003).
      const roomId = idSchema.safeParse(request.params.roomId);
      if (!roomId.success) return sendError(reply, 404, 'ROOM_NOT_FOUND');

      const result = await deps.displayPairing.issue(administratorId, roomId.data as RoomId);
      if (!result.ok) {
        if (result.code === 'PAIRING_BUSY') {
          // The store is full of live codes: refused, never at the expense of another host's code.
          void reply.header('retry-after', 30);
          return sendError(reply, 429, 'RATE_LIMITED');
        }
        return sendError(reply, ISSUE_STATUS[result.code], result.code);
      }
      request.log.info(
        {
          action: 'issueDisplayPairingCode',
          administratorId,
          roomId: roomId.data,
          roomSessionId: result.roomSessionId,
        },
        'room operation',
      );
      const body: DisplayPairingCodeResponse = {
        code: result.code,
        expiresAt: result.expiresAt.toISOString(),
      };
      return reply.send(body);
    },
  );
}

/** Big screen side, public, registered on the application. */
export function registerDisplayPairRoute(
  app: FastifyInstance,
  deps: DisplayPairingRouteDependencies,
): void {
  const now = deps.now ?? (() => new Date());
  const failures = new SlidingWindowLimiter(
    deps.pairingFailuresPerIpPerMinute ?? DEFAULT_PAIRING_FAILURES_PER_IP_PER_MINUTE,
    WINDOW_MS,
  );

  app.post(DISPLAY_PAIR_PATH, { bodyLimit: 1024 }, async (request, reply) => {
    noStore(reply);
    const key = `ip:${clientGroup(request.ip)}`;
    const refuse = (status: number, code: Parameters<typeof sendError>[2]) => {
      // Every failure counts, even a malformed code: it is the same guesser.
      failures.hit(key, now().getTime());
      request.log.info({ code }, 'display pairing refused');
      return sendError(reply, status, code);
    };

    // The limit is read before the code is looked at, so a blocked guesser learns nothing from the answers.
    const limit = failures.check(key, now().getTime());
    if (!limit.allowed) {
      void reply.header('retry-after', Math.max(1, Math.ceil(limit.retryAfterMs / 1000)));
      return sendError(reply, 429, 'RATE_LIMITED');
    }

    const body = displayPairRequestSchema.safeParse(request.body);
    if (!body.success) return refuse(400, 'INVALID_MESSAGE');

    const result = await deps.displayPairing.redeem(body.data.code);
    if (!result.ok) return refuse(REDEEM_STATUS[result.code], result.code);

    // Identifiers only: neither the code nor the credential is logged (invariant 6).
    request.log.info({ roomSessionId: result.roomSessionId }, 'display paired');
    const response: DisplayPairResponse = { credential: result.credential };
    return reply.send(response);
  });
}
