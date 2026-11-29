import { PUBLIC_CODE_PATTERN, validateNickname } from '@vuoo/domain';
import { z } from 'zod';

import { localeSchema } from '../locale.js';
import { idSchema } from '../realtime/common.js';
import type { ErrorCode } from '../realtime/errors.js';

// Participant join through the Controller (docs/realtime-protocol.md §6.1; ADR-0006, ADR-0004): POST /api/v1/rooms/join.
// Minimal collection: only the nickname; room and session are resolved by the server from the public code.

/** Accepts the code typed in lowercase or with spaces at the edges. */
export const publicCodeInputSchema = z
  .string()
  .max(32)
  .transform((value) => value.trim().toUpperCase())
  .pipe(z.string().regex(PUBLIC_CODE_PATTERN));

/** Validates with the domain rule and returns the normalized nickname (without suffix; the server resolves duplicates). */
export const nicknameInputSchema = z
  .string()
  .max(256)
  .transform((value, context) => {
    const result = validateNickname(value);
    if (result.ok) return result.nickname;
    context.addIssue({ code: 'custom', message: result.reason });
    return z.NEVER;
  });

export const participantJoinRequestSchema = z.strictObject({
  publicCode: publicCodeInputSchema,
  nickname: nicknameInputSchema,
});
export type ParticipantJoinRequest = z.infer<typeof participantJoinRequestSchema>;

/**
 * The credential travels only in the body of this response (HTTPS) and then in the payload of
 * `connection.authenticate`; never in a URL or query string (docs/realtime-protocol.md §6.1).
 * `nickname` is the final nickname, already with the automatic suffix when there was a duplicate.
 * `locale` is the room locale (ADR-0011), so the Controller renders the first screens in the room's language before
 * the first `room.snapshot`; the snapshot repeats it. Optional in the schema (additive, docs/realtime-protocol.md §16): the
 * server always sends it, and a response stored before the field existed still parses.
 */
export const participantJoinResponseSchema = z.object({
  participantId: idSchema,
  nickname: z.string(),
  credential: z.string().min(16).max(512),
  locale: localeSchema.optional(),
});
export type ParticipantJoinResponse = z.infer<typeof participantJoinResponseSchema>;

/** Expected error responses of the join, besides INTERNAL_ERROR. */
export const PARTICIPANT_JOIN_ERROR_CODES = [
  'INVALID_MESSAGE',
  'ROOM_NOT_FOUND',
  'ROOM_NOT_OPEN',
  'ROOM_FULL',
  'RATE_LIMITED',
] as const satisfies readonly ErrorCode[];
