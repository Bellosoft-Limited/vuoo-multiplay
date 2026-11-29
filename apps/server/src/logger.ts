import type { FastifyServerOptions } from 'fastify';
import type { Config } from './config.js';

export type SafeError = {
  type: string;
  message: string;
  code?: string;
  stack: string;
};

function codeOf(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || !('code' in value)) return undefined;
  return typeof value.code === 'string' ? value.code : undefined;
}

/**
 * Error ready for logging, without request data (invariant 6). Discards the extra properties:
 * DrizzleQueryError carries `params` (e-mail, token and password hashes) in the message and in the object,
 * and the pg error carries `detail` with the values of the refused row.
 */
export function safeError(error: unknown): SafeError {
  if (!(error instanceof Error)) {
    return { type: typeof error, message: 'Non-Error value thrown', stack: '' };
  }
  if ('params' in error) {
    const cause = error.cause;
    return {
      type: error.name,
      message: 'Failure in database query',
      ...(codeOf(cause) ? { code: codeOf(cause) } : {}),
      // The stack of DrizzleQueryError itself starts with the message, which contains the parameters.
      stack: cause instanceof Error ? (cause.stack ?? '') : '',
    };
  }
  return {
    type: error.name,
    message: error.message,
    ...(codeOf(error) ? { code: codeOf(error) } : {}),
    stack: error.stack ?? '',
  };
}

/** JSON logs with redaction of tokens, cookies and authorization (docs/stack.md §14). */
export function loggerOptions(config: Pick<Config, 'LOG_LEVEL'>): FastifyServerOptions['logger'] {
  return {
    level: config.LOG_LEVEL,
    serializers: { err: safeError },
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
        '*.token',
        '*.password',
        '*.credential',
      ],
      censor: '[REDACTED]',
    },
  };
}
