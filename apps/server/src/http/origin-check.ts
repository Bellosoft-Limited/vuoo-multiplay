import type { FastifyReply, FastifyRequest } from 'fastify';

import { sendError } from './errors.js';

// Defense in depth against CSRF beyond SameSite=Lax: methods that change
// state are accepted only from the own site or from a configured origin (the Admin app).

export interface OriginPolicy {
  /** Origens exatas aceitas, ex.: `http://localhost:5173`. */
  allowedOrigins: readonly string[];
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function ownOrigin(request: FastifyRequest): string {
  return `${request.protocol}://${request.host}`;
}

/**
 * Without `Origin` and without `Sec-Fetch-Site` the request does not come from a browser (curl, scripts): there is
 * no victim cookie to exploit, so it is accepted. Current browsers always send `Origin` on POST.
 */
export function isTrustedOrigin(request: FastifyRequest, policy: OriginPolicy): boolean {
  if (SAFE_METHODS.has(request.method)) return true;
  const site = request.headers['sec-fetch-site'];
  if (site === 'same-origin') return true;
  const origin = request.headers.origin;
  if (origin === undefined) return site === undefined || site === 'none';
  if (policy.allowedOrigins.includes(origin)) return true;
  return origin === ownOrigin(request);
}

/** `onRequest` hook: responds 403 FORBIDDEN before any other processing. */
export function originGuard(policy: OriginPolicy) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (isTrustedOrigin(request, policy)) return undefined;
    request.log.warn(
      { origin: request.headers.origin?.slice(0, 200) },
      'origin refused in administrative operation',
    );
    // Returning the reply ends the request cycle in Fastify's async hooks.
    return sendError(reply, 403, 'FORBIDDEN');
  };
}
