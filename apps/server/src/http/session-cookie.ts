import type { FastifyReply, FastifyRequest } from 'fastify';

// Administrative session cookie (ADR-0005; docs/stack.md §6.2): HttpOnly, SameSite=Lax and Secure in production.
// In production the __Host- prefix prevents a subdomain from writing a cookie with the same name
// (cookie tossing and session fixation); the browser requires Secure, Path=/ and no Domain.

export const ADMIN_SESSION_COOKIE = 'vuoo_admin_session';
export const SECURE_ADMIN_SESSION_COOKIE = `__Host-${ADMIN_SESSION_COOKIE}`;

export interface SessionCookieOptions {
  secure: boolean;
}

const cookieName = (options: SessionCookieOptions) =>
  options.secure ? SECURE_ADMIN_SESSION_COOKIE : ADMIN_SESSION_COOKIE;

function serialize(value: string, maxAgeSeconds: number, options: SessionCookieOptions): string {
  const attributes = [
    `${cookieName(options)}=${value}`,
    `Path=${options.secure ? '/' : '/api'}`,
    `Max-Age=${maxAgeSeconds}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (options.secure) attributes.push('Secure');
  return attributes.join('; ');
}

export function setSessionCookie(
  reply: FastifyReply,
  token: string,
  expiresAt: Date,
  now: Date,
  options: SessionCookieOptions,
): void {
  const maxAgeSeconds = Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 1000));
  void reply.header('set-cookie', serialize(token, maxAgeSeconds, options));
}

export function clearSessionCookie(reply: FastifyReply, options: SessionCookieOptions): void {
  void reply.header('set-cookie', serialize('', 0, options));
}

/**
 * Session cookie token, if there is exactly one. A repeated cookie indicates a cookie planted
 * by another site of the same domain and is treated as no session.
 */
export function readSessionToken(
  request: FastifyRequest,
  options: SessionCookieOptions,
): string | undefined {
  const header = request.headers.cookie;
  if (!header) return undefined;
  const name = cookieName(options);
  const values: string[] = [];
  for (const pair of header.split(';')) {
    const separator = pair.indexOf('=');
    if (separator === -1 || pair.slice(0, separator).trim() !== name) continue;
    values.push(pair.slice(separator + 1).trim());
  }
  const [value] = values;
  return values.length === 1 && value ? value : undefined;
}
