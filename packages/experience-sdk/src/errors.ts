import { DEFAULT_ERROR_MESSAGES, type ErrorCode } from '@vuoo/contracts';

/** Codes the experience itself uses to reject a command (05 §13). */
export type ExperienceRejectionCode = Extract<
  ErrorCode,
  'INVALID_COMMAND' | 'COMMAND_NOT_ALLOWED' | 'EXPERIENCE_NOT_READY'
>;

/**
 * Command rejection by the experience. The message sent to the client is always the code's default;
 * `detail` stays only on the server (log), never on the client.
 */
export class ExperienceError extends Error {
  readonly code: ExperienceRejectionCode;
  readonly detail: string | undefined;

  constructor(code: ExperienceRejectionCode, detail?: string) {
    super(DEFAULT_ERROR_MESSAGES[code]);
    this.name = 'ExperienceError';
    this.code = code;
    this.detail = detail;
  }
}

export function isExperienceError(error: unknown): error is ExperienceError {
  return error instanceof ExperienceError;
}
