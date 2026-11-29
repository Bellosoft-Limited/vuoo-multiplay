import { z } from 'zod';

import { type ClientMessage, clientMessageSchema } from './client-messages.js';
import { SUPPORTED_PROTOCOL_VERSIONS } from './common.js';
import type { ErrorCode } from './errors.js';
import { type ServerMessage, serverMessageSchema } from './server-messages.js';

export type ParseResult<T> =
  | { ok: true; message: T }
  | {
      ok: false;
      code: ErrorCode;
      /** Readable messageId, to correlate the error. */ correlationId: string | null;
    };

const headerSchema = z.object({
  protocolVersion: z.number(),
  messageId: z.uuid().optional().catch(undefined),
});

/**
 * `messageId` of a client message without validating the rest, to correlate a refusal that
 * happens before full validation (e.g. `RATE_LIMITED`). `null` when there is no readable UUID.
 */
export function correlationIdOf(value: unknown): string | null {
  const header = headerSchema.safeParse(value);
  return header.success ? (header.data.messageId ?? null) : null;
}

/**
 * Validates a client message already decoded from JSON (server edge — docs/stack.md §5).
 * An unsupported version becomes `UNSUPPORTED_PROTOCOL_VERSION`; any other failure becomes `INVALID_MESSAGE`.
 * Never returns the Zod text.
 */
export function parseClientMessage(value: unknown): ParseResult<ClientMessage> {
  const header = headerSchema.safeParse(value);
  const correlationId = header.success ? (header.data.messageId ?? null) : null;
  if (header.success && !SUPPORTED_PROTOCOL_VERSIONS.includes(header.data.protocolVersion)) {
    return { ok: false, code: 'UNSUPPORTED_PROTOCOL_VERSION', correlationId };
  }
  const result = clientMessageSchema.safeParse(value);
  return result.success
    ? { ok: true, message: result.data }
    : { ok: false, code: 'INVALID_MESSAGE', correlationId };
}

/** Validates a server message (client edge). */
export function parseServerMessage(value: unknown): ParseResult<ServerMessage> {
  const result = serverMessageSchema.safeParse(value);
  return result.success
    ? { ok: true, message: result.data }
    : { ok: false, code: 'INVALID_MESSAGE', correlationId: null };
}

/** Versioned catalogue of message types. */
export const CLIENT_MESSAGE_TYPES = clientMessageSchema.options.map(
  (option) => option.shape.type.value,
);
export const SERVER_MESSAGE_TYPES = serverMessageSchema.options.map(
  (option) => option.shape.type.value,
);
