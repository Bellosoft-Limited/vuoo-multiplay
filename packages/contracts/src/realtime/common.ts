import { z } from 'zod';

/** Major protocol version sent in every envelope (docs/realtime-protocol.md §5, §16). */
export const PROTOCOL_VERSION = 1;
export const SUPPORTED_PROTOCOL_VERSIONS: readonly number[] = [PROTOCOL_VERSION];

/**
 * Realtime client types (docs/realtime-protocol.md §4). `HOST` is the room owner's web session without a seat (ADR-0008; it was `ADMIN`).
 * A `CONTROLLER` may also carry host rights when the owner joined as a player.
 */
export const clientTypeSchema = z.enum(['HOST', 'DISPLAY', 'CONTROLLER']);
export type ClientType = z.infer<typeof clientTypeSchema>;

/** States from docs/domain-model.md §5, §7 and §8. */
export const roomStatusSchema = z.enum(['DRAFT', 'OPEN', 'CLOSED', 'ARCHIVED']);
export const participantPresenceSchema = z.enum([
  'JOINING',
  'CONNECTED',
  'DISCONNECTED',
  'LEFT',
  'EXPIRED',
]);
export const experienceStatusSchema = z.enum([
  'LOADED',
  'READY',
  'RUNNING',
  'PAUSED',
  'FINISHED',
  'STOPPED',
]);
export type RoomStatus = z.infer<typeof roomStatusSchema>;
export type ParticipantPresence = z.infer<typeof participantPresenceSchema>;
export type ExperienceStatus = z.infer<typeof experienceStatusSchema>;

export const idSchema = z.uuid();
export const isoDateTimeSchema = z.iso.datetime({ offset: true });

/** Name of an experience command or event: `<namespace>.<entity>[.<verb>]`, lowercase (docs/realtime-protocol.md §7). */
export const experienceMessageNameSchema = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9]*(\.[a-z][a-z0-9_]*)+$/);

/** Experience payload: JSON object, validated afterwards by the experience own schema (docs/experience-sdk.md §8). */
export const experienceDataSchema = z.record(z.string(), z.unknown());

export const participantSummarySchema = z.object({
  participantId: idSchema,
  nickname: z.string().min(1).max(30),
  presence: participantPresenceSchema,
});
export type ParticipantSummary = z.infer<typeof participantSummarySchema>;
