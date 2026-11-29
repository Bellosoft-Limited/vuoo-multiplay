import { DEFAULT_ERROR_MESSAGES, type ErrorCode, type HttpErrorResponse } from '@vuoo/contracts';
import type { FastifyReply } from 'fastify';

/** HTTP error with a stable code and default message, without internal details (docs/stack.md §6.2). */
export function sendError(reply: FastifyReply, status: number, code: ErrorCode) {
  const body: HttpErrorResponse = { code, message: DEFAULT_ERROR_MESSAGES[code] };
  return reply.code(status).send(body);
}
