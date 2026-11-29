import { z } from 'zod';

import {
  PROTOCOL_VERSION,
  experienceDataSchema,
  experienceMessageNameSchema,
  idSchema,
  isoDateTimeSchema,
} from './common.js';

/**
 * Client → server messages (docs/realtime-protocol.md §5.1 and §7). Strict objects: unknown fields are rejected (docs/realtime-protocol.md §14).
 * The target room never comes from the client; the server resolves it from the credential (invariant 2).
 */
function clientMessage<const T extends string, P extends z.ZodType>(type: T, payload: P) {
  return z.strictObject({
    protocolVersion: z.literal(PROTOCOL_VERSION),
    messageId: idSchema,
    type: z.literal(type),
    sentAt: isoDateTimeSchema.optional(),
    payload,
  });
}

const empty = z.strictObject({});

/** First mandatory message of any connection (docs/realtime-protocol.md §6). */
export const connectionAuthenticateSchema = clientMessage(
  'connection.authenticate',
  z.strictObject({ credential: z.string().min(16).max(512) }),
);

/** Experience command sent by the participant. */
export const controllerCommandSchema = clientMessage(
  'controller.command',
  z.strictObject({ command: experienceMessageNameSchema, data: experienceDataSchema }),
);

/**
 * Experience command sent by a `HOST` connection (ADR-0006, ADR-0008; it was `admin.command`). A Controller with host rights
 * sends its host commands as `controller.command`: the server picks the actor from the connection rights.
 */
export const hostCommandSchema = clientMessage(
  'host.command',
  z.strictObject({ command: experienceMessageNameSchema, data: experienceDataSchema }),
);

/** Explicit exit of the participant. */
export const controllerLeaveSchema = clientMessage('controller.leave', empty);

/** Request for a new snapshot, for example after detecting an out-of-order sequence (docs/realtime-protocol.md §10). */
export const roomSnapshotRequestSchema = clientMessage('room.snapshot.request', empty);

export const clientMessageSchema = z.discriminatedUnion('type', [
  connectionAuthenticateSchema,
  controllerCommandSchema,
  hostCommandSchema,
  controllerLeaveSchema,
  roomSnapshotRequestSchema,
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type ClientMessageType = ClientMessage['type'];
export type ClientMessageOf<T extends ClientMessageType> = Extract<ClientMessage, { type: T }>;
