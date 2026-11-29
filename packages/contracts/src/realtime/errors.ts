import { z } from 'zod';

/**
 * Stable error codes of the protocol (docs/realtime-protocol.md §9) and of the SDK (docs/experience-sdk.md §13).
 * Clients decide the text shown for the code; the default message is safe and has no internal details.
 */
export const ERROR_CODES = [
  // Protocol
  'INVALID_MESSAGE',
  'UNSUPPORTED_PROTOCOL_VERSION',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'ROOM_NOT_FOUND',
  'ROOM_NOT_OPEN',
  'ROOM_FULL',
  'SESSION_EXPIRED',
  'PARTICIPANT_NOT_FOUND',
  'RATE_LIMITED',
  'INVALID_EXPERIENCE_COMMAND',
  'INVALID_STATE_TRANSITION',
  'INTERNAL_ERROR',
  // Sign-in and sign-up through an identity provider (HTTP only; ADR-0005)
  'INVALID_CREDENTIALS',
  'EMAIL_IN_USE',
  'WEAK_PASSWORD',
  'GUEST_ACCOUNT_NOT_ALLOWED',
  'IDENTITY_PROVIDER_UNAVAILABLE',
  // Room creation limits and the public catalog (HTTP only; ADR-0006)
  'OPEN_ROOM_LIMIT_REACHED',
  'ROOM_CREATION_LIMIT_REACHED',
  'EXPERIENCE_NOT_FOUND',
  // Presentation of the experience (ADR-0008): starting
  'DISPLAY_NOT_CONNECTED',
  // Display pairing (HTTP only; ADR-0008)
  'DISPLAY_NOT_USED',
  'PAIRING_CODE_INVALID',
  'PAIRING_CODE_EXPIRED',
  // Experience SDK
  'INVALID_CONFIGURATION',
  'LOCALE_NOT_SUPPORTED',
  'UNSUPPORTED_SDK_VERSION',
  'INVALID_COMMAND',
  'COMMAND_NOT_ALLOWED',
  'EXPERIENCE_NOT_READY',
  'EXPERIENCE_TIMEOUT',
  'EXPERIENCE_INTERNAL_ERROR',
] as const;

export const errorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const DEFAULT_ERROR_MESSAGES: Record<ErrorCode, string> = {
  INVALID_MESSAGE: 'The message is invalid',
  UNSUPPORTED_PROTOCOL_VERSION: 'The protocol version is not supported',
  UNAUTHENTICATED: 'Authentication is required',
  FORBIDDEN: 'This action is not allowed for this client',
  ROOM_NOT_FOUND: 'The room was not found',
  ROOM_NOT_OPEN: 'The room is not accepting participants',
  ROOM_FULL: 'The room is full',
  SESSION_EXPIRED: 'The session has expired',
  PARTICIPANT_NOT_FOUND: 'The participant was not found',
  RATE_LIMITED: 'Too many messages',
  INVALID_EXPERIENCE_COMMAND: 'The experience command is invalid',
  INVALID_STATE_TRANSITION: 'The requested state transition is not allowed',
  INTERNAL_ERROR: 'An internal error occurred',
  INVALID_CREDENTIALS: 'The e-mail or the password is incorrect',
  EMAIL_IN_USE: 'The e-mail already has an account',
  WEAK_PASSWORD: 'The password does not meet the password rules',
  GUEST_ACCOUNT_NOT_ALLOWED: 'Guest accounts cannot sign in',
  IDENTITY_PROVIDER_UNAVAILABLE: 'The sign-in service is unavailable',
  OPEN_ROOM_LIMIT_REACHED: 'The limit of open rooms was reached',
  ROOM_CREATION_LIMIT_REACHED: 'Too many rooms were created recently',
  EXPERIENCE_NOT_FOUND: 'The experience was not found',
  DISPLAY_NOT_CONNECTED: 'Connect the big screen before starting',
  DISPLAY_NOT_USED: 'This game does not use a big screen',
  PAIRING_CODE_INVALID: 'The pairing code is not valid',
  PAIRING_CODE_EXPIRED: 'The pairing code expired or was already used',
  INVALID_CONFIGURATION: 'The experience configuration is invalid',
  LOCALE_NOT_SUPPORTED: 'The experience does not support the chosen locale',
  UNSUPPORTED_SDK_VERSION: 'The experience SDK version is not supported',
  INVALID_COMMAND: 'The command is invalid',
  COMMAND_NOT_ALLOWED: 'The command is not allowed right now',
  EXPERIENCE_NOT_READY: 'The experience is not ready',
  EXPERIENCE_TIMEOUT: 'The experience did not respond in time',
  EXPERIENCE_INTERNAL_ERROR: 'The experience failed',
};

/** Errors for which repeating the same command later may succeed. */
export const RETRYABLE_ERROR_CODES: ReadonlySet<ErrorCode> = new Set([
  'RATE_LIMITED',
  'ROOM_CREATION_LIMIT_REACHED',
  'INTERNAL_ERROR',
  'EXPERIENCE_NOT_READY',
  'EXPERIENCE_TIMEOUT',
]);

/**
 * WebSocket close codes (4000–4999 range, used by the application).
 * The textual reason is short and never contains credentials.
 */
export const CLOSE_CODES = {
  /** The room session was ended or restarted. */
  ROOM_CLOSED: 4000,
  /** Another connection took over the same credential. */
  REPLACED: 4001,
  /** The participant left explicitly. */
  LEFT: 4002,
  /** The first message was not `connection.authenticate` or was invalid. */
  INVALID_HANDSHAKE: 4400,
  /** Credential invalid, expired or revoked. */
  UNAUTHENTICATED: 4401,
  /** `connection.authenticate` did not arrive in time (ADR-0009). */
  AUTHENTICATION_TIMEOUT: 4408,
  /** No pong within the heartbeat deadline (ADR-0009). */
  HEARTBEAT_TIMEOUT: 4409,
  /** Client too slow to consume the messages. */
  SLOW_CONSUMER: 4429,
  /** Server shutting down. */
  SERVER_SHUTDOWN: 4503,
} as const;
