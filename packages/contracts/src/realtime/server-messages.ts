import { PUBLIC_CODE_PATTERN } from '@vuoo/domain';
import { z } from 'zod';

import {
  PROTOCOL_VERSION,
  clientTypeSchema,
  experienceMessageNameSchema,
  experienceStatusSchema,
  idSchema,
  isoDateTimeSchema,
  participantSummarySchema,
  roomStatusSchema,
} from './common.js';
import { localeSchema } from '../locale.js';
import { errorCodeSchema } from './errors.js';

/**
 * Server → client messages (docs/realtime-protocol.md §5.2 and §8). Non-strict objects: clients ignore new fields,
 * which allows adding optional fields without a new version (docs/realtime-protocol.md §16).
 */
const base = {
  protocolVersion: z.literal(PROTOCOL_VERSION),
  messageId: idSchema,
  serverTime: isoDateTimeSchema,
};

/** Connection message (ACK, error, acceptance): no room sequence. */
function connectionMessage<const T extends string, P extends z.ZodType>(type: T, payload: P) {
  return z.object({ ...base, type: z.literal(type), payload });
}

/**
 * Room message: carries `roomSessionId` and `sequence` (global per RoomSession, ADR-0009).
 * Each client receives only what is addressed to it, so the sequence it sees is increasing but may have gaps.
 */
function roomMessage<const T extends string, P extends z.ZodType>(type: T, payload: P) {
  return z.object({
    ...base,
    type: z.literal(type),
    roomSessionId: idSchema,
    sequence: z.number().int().nonnegative(),
    payload,
  });
}

// Connection
export const connectionAcceptedSchema = connectionMessage(
  'connection.accepted',
  z.object({
    clientType: clientTypeSchema,
    /** true when the connection resumes an existing participant (reconnection). */
    resumed: z.boolean(),
    participant: z.object({ participantId: idSchema, nickname: z.string() }).optional(),
  }),
);
export const connectionRejectedSchema = connectionMessage(
  'connection.rejected',
  z.object({ code: errorCodeSchema, message: z.string() }),
);
export const commandAckSchema = connectionMessage(
  'command.ack',
  z.object({ correlationId: idSchema, status: z.literal('accepted') }),
);
export const protocolErrorSchema = connectionMessage(
  'protocol.error',
  z.object({
    /** `messageId` of the failed command; null when the message could not be read. */
    correlationId: idSchema.nullable(),
    code: errorCodeSchema,
    message: z.string(),
    retryable: z.boolean(),
  }),
);

// Snapshot (content per client type — docs/realtime-protocol.md §10, ADR-0009)
export const experienceSnapshotSchema = z.object({
  key: z.string(),
  status: experienceStatusSchema,
  stateVersion: z.number().int().nonnegative(),
  state: z.unknown(),
  /**
   * Normalized configuration of the instance, the same for all screens: the experience interfaces
   * receive it in the `mount` context (ADR-0009). It never contains a secret. Optional for compatibility.
   */
  configuration: z.unknown().optional(),
  /** Only for the Controller that owns the state. */
  privateState: z.unknown().optional(),
});
/** Room control data, only for the Host (ADR-0002): what it needs to operate the session. */
export const roomControlSnapshotSchema = z.object({
  roomId: idSchema,
  roomSessionId: idSchema,
  sessionSequenceNumber: z.number().int().positive(),
  /** `null` if the room has no published code (ARCHIVED). */
  publicCode: z.string().regex(PUBLIC_CODE_PATTERN).nullable(),
  maxParticipants: z.number().int().positive(),
  /** Participants with CONNECTED presence at the time of the snapshot. */
  connectedCount: z.number().int().nonnegative(),
});
export const roomSnapshotSchema = roomMessage(
  'room.snapshot',
  z.object({
    room: z.object({
      status: roomStatusSchema,
      /**
       * Room locale (ADR-0011), for every audience: Display and Controller render in it and the experience
       * client takes `locale` and `t` from it. Optional in the schema (additive, docs/realtime-protocol.md §16); the server always sends it.
       */
      locale: localeSchema.optional(),
      /** Display and Host: the room name and participant limit. */
      name: z.string().min(1).max(100).optional(),
      maxParticipants: z.number().int().positive().optional(),
      /**
       * Display and Host: the public code, so the big screen can show the join QR Code. Not a credential
       * (ADR-0006); `null` when the room has none. Optional in the schema (additive, docs/realtime-protocol.md §16).
       */
      publicCode: z.string().regex(PUBLIC_CODE_PATTERN).nullable().optional(),
    }),
    /** Display and Host: all participants. */
    participants: z.array(participantSummarySchema).max(1000).optional(),
    /** Controller: only its own participant. */
    self: participantSummarySchema.optional(),
    /** Host only. */
    control: roomControlSnapshotSchema.optional(),
    /**
     * Who is viewing (ADR-0008), for Host and Controller: the participant of the connection, or `null` for a Host
     * without a seat, and whether it carries host rights. Resolved by the server from the credential, never from a
     * client field. Optional in the schema (additive, docs/realtime-protocol.md §16); the server always sends it to those audiences.
     */
    viewer: z.strictObject({ participantId: idSchema.nullable(), isHost: z.boolean() }).optional(),
    experience: experienceSnapshotSchema.nullable(),
  }),
);

// Room
export const roomStatusChangedSchema = roomMessage(
  'room.status.changed',
  z.object({ status: roomStatusSchema }),
);
export const roomClosedSchema = roomMessage(
  'room.closed',
  z.object({ reason: z.enum(['closed', 'restarted', 'expired', 'shutdown']) }),
);

// Participants
const participantEvent = <const T extends string>(type: T) =>
  roomMessage(type, z.object({ participant: participantSummarySchema }));
export const participantJoinedSchema = participantEvent('room.participant.joined');
export const participantUpdatedSchema = participantEvent('room.participant.updated');
export const participantDisconnectedSchema = participantEvent('room.participant.disconnected');
export const participantReconnectedSchema = participantEvent('room.participant.reconnected');
export const participantLeftSchema = participantEvent('room.participant.left');
export const participantExpiredSchema = participantEvent('room.participant.expired');

// Experience
const experienceLifecycle = <const T extends string>(type: T) =>
  roomMessage(type, z.object({ key: z.string(), status: experienceStatusSchema }));
export const experienceLoadedSchema = experienceLifecycle('experience.loaded');
export const experienceReadySchema = experienceLifecycle('experience.ready');
export const experienceStartedSchema = experienceLifecycle('experience.started');
export const experiencePausedSchema = experienceLifecycle('experience.paused');
export const experienceResumedSchema = experienceLifecycle('experience.resumed');
export const experienceFinishedSchema = experienceLifecycle('experience.finished');
export const experienceStoppedSchema = experienceLifecycle('experience.stopped');
export const experienceStateUpdatedSchema = roomMessage(
  'experience.state.updated',
  z.object({ key: z.string(), stateVersion: z.number().int().nonnegative(), state: z.unknown() }),
);
export const experienceParticipantStateUpdatedSchema = roomMessage(
  'experience.participant_state.updated',
  z.object({ key: z.string(), stateVersion: z.number().int().nonnegative(), state: z.unknown() }),
);
export const experienceEventSchema = roomMessage(
  'experience.event',
  z.object({
    key: z.string(),
    event: z.object({ type: experienceMessageNameSchema, eventId: idSchema, payload: z.unknown() }),
  }),
);

export const serverMessageSchema = z.discriminatedUnion('type', [
  connectionAcceptedSchema,
  connectionRejectedSchema,
  commandAckSchema,
  protocolErrorSchema,
  roomSnapshotSchema,
  roomStatusChangedSchema,
  roomClosedSchema,
  participantJoinedSchema,
  participantUpdatedSchema,
  participantDisconnectedSchema,
  participantReconnectedSchema,
  participantLeftSchema,
  participantExpiredSchema,
  experienceLoadedSchema,
  experienceReadySchema,
  experienceStartedSchema,
  experiencePausedSchema,
  experienceResumedSchema,
  experienceFinishedSchema,
  experienceStoppedSchema,
  experienceStateUpdatedSchema,
  experienceParticipantStateUpdatedSchema,
  experienceEventSchema,
]);

export type ServerMessage = z.infer<typeof serverMessageSchema>;
export type ServerMessageType = ServerMessage['type'];
export type ServerMessageOf<T extends ServerMessageType> = Extract<ServerMessage, { type: T }>;
/** Messages that carry the room `sequence`. */
export type RoomMessage = Extract<ServerMessage, { sequence: number }>;
export type RoomMessageType = RoomMessage['type'];
export type RoomSnapshotPayload = ServerMessageOf<'room.snapshot'>['payload'];
export type RoomControlSnapshot = z.infer<typeof roomControlSnapshotSchema>;
export type ExperienceSnapshot = z.infer<typeof experienceSnapshotSchema>;
