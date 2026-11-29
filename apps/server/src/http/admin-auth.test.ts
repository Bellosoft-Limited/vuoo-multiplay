import { USER_SESSION_TTL_MS } from '@vuoo/domain';
import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app.js';
import {
  fakeClock,
  inMemoryUserAuth,
  testAppDependencies,
  type InMemoryUserRepository,
} from '../application/test-support.js';
import { hashToken } from '../security/tokens.js';
import { ADMIN_SESSION_COOKIE, SECURE_ADMIN_SESSION_COOKIE } from './session-cookie.js';

const EMAIL = 'ana@exemplo.com';
const PASSWORD = 'strong-password-123';

let repository: InMemoryUserRepository;
let clock: ReturnType<typeof fakeClock>;
let app: FastifyInstance;

async function setup(secure = false) {
  clock = fakeClock();
  const auth = inMemoryUserAuth(clock.now);
  repository = auth.repository;
  await auth.localSignIn.createUser({
    email: EMAIL,
    displayName: 'Ana',
    password: PASSWORD,
    isOperator: true,
  });
  app = buildApp(
    testAppDependencies({
      userSessions: auth.userSessions,
      localSignIn: auth.localSignIn,
      cookies: { secure },
      now: clock.now,
    }),
  );
}

function login(body: unknown, remoteAddress = '203.0.113.10') {
  return app.inject({
    method: 'POST',
    url: '/api/v1/admin/auth/login',
    payload: body as object,
    remoteAddress,
  });
}

function sessionCookie(setCookie: string | string[] | undefined): string {
  const header = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  const match = new RegExp(`${ADMIN_SESSION_COOKIE}=([^;]*)`).exec(header ?? '');
  if (!match?.[1]) throw new Error('session cookie missing');
  return match[1];
}

const getSession = (token?: string) =>
  app.inject({
    method: 'GET',
    url: '/api/v1/admin/auth/session',
    ...(token ? { cookies: { [ADMIN_SESSION_COOKIE]: token } } : {}),
  });

describe('POST /api/v1/admin/auth/login', () => {
  beforeEach(() => setup());

  it('authenticates and delivers the token only in an HttpOnly cookie, SameSite=Lax, valid for 12 h', async () => {
    const response = await login({ email: EMAIL, password: PASSWORD });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      user: { id: expect.any(String) as string, displayName: 'Ana', isOperator: true },
      expiresAt: new Date(clock.now().getTime() + USER_SESSION_TTL_MS).toISOString(),
    });
    const setCookie = String(response.headers['set-cookie']);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Path=/api');
    expect(setCookie).toContain(`Max-Age=${USER_SESSION_TTL_MS / 1000}`);
    expect(setCookie).not.toContain('Secure');

    const token = sessionCookie(response.headers['set-cookie']);
    expect(response.body).not.toContain(token);
    expect(repository.sessions.has(hashToken(token))).toBe(true);
    expect(repository.sessions.has(token)).toBe(false);
  });

  it('in production uses a __Host- cookie with Secure and Path=/, which subdomains cannot write', async () => {
    await setup(true);
    const response = await login({ email: EMAIL, password: PASSWORD });
    const setCookie = String(response.headers['set-cookie']);
    expect(setCookie).toMatch(/^__Host-vuoo_admin_session=[A-Za-z0-9_-]{43}; Path=\/;/);
    expect(setCookie).toContain('Secure');
    expect(setCookie).not.toContain('Domain');

    const token = /^__Host-vuoo_admin_session=([^;]+)/.exec(setCookie)?.[1] ?? '';
    const withSecureCookie = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/auth/session',
      cookies: { [SECURE_ADMIN_SESSION_COOKIE]: token },
    });
    expect(withSecureCookie.statusCode).toBe(200);
    const withDevCookie = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/auth/session',
      cookies: { [ADMIN_SESSION_COOKIE]: token },
    });
    expect(withDevCookie.statusCode).toBe(401);
  });

  it('refuses wrong password and unknown e-mail with the same response, without cookie', async () => {
    const wrongPassword = await login({ email: EMAIL, password: 'wrong-password' });
    const unknownEmail = await login({ email: 'bia@exemplo.com', password: PASSWORD });

    for (const response of [wrongPassword, unknownEmail]) {
      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({
        code: 'UNAUTHENTICATED',
        message: 'Authentication is required',
      });
      expect(response.headers['set-cookie']).toBeUndefined();
    }
  });

  it.each([
    ['no body', undefined],
    ['invalid e-mail', { email: 'ana', password: PASSWORD }],
    ['extra field', { email: EMAIL, password: PASSWORD, userId: 'x' }],
  ])('responds 400 for an invalid body (%s)', async (_case, body) => {
    const response = await login(body);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'INVALID_MESSAGE' });
  });

  it('wrong passwords from other addresses do not lock the owner of the e-mail out', async () => {
    for (let i = 0; i < 5; i++) {
      expect(
        (await login({ email: EMAIL, password: 'errada' }, `198.51.100.${i}`)).statusCode,
      ).toBe(401);
    }
    expect((await login({ email: EMAIL, password: PASSWORD }, '198.51.100.99')).statusCode).toBe(
      200,
    );
  });

  it('caps the attempts against one e-mail across all addresses at 30 per minute', async () => {
    for (let i = 0; i < 30; i++) {
      await login({ email: EMAIL, password: 'errada' }, `198.51.100.${i}`);
    }
    const blocked = await login({ email: EMAIL, password: PASSWORD }, '198.51.100.99');
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toMatchObject({ code: 'RATE_LIMITED' });
    expect(blocked.headers['retry-after']).toBe('60');

    clock.advance(60_000);
    expect((await login({ email: EMAIL, password: PASSWORD }, '198.51.100.99')).statusCode).toBe(
      200,
    );
  });

  it('counts the addresses of one IPv6 /64 as a single client', async () => {
    for (let i = 0; i < 5; i++) {
      await login({ email: `alvo${i}@exemplo.com`, password: 'errada' }, `2001:db8:1:2::${i + 1}`);
    }
    expect((await login({ email: EMAIL, password: PASSWORD }, '2001:db8:1:2::ff')).statusCode).toBe(
      429,
    );
    expect((await login({ email: EMAIL, password: PASSWORD }, '2001:db8:1:3::1')).statusCode).toBe(
      200,
    );
  });

  it('limits to 5 attempts per minute per IP, even when varying the e-mail', async () => {
    for (let i = 0; i < 5; i++) {
      await login({ email: `alvo${i}@exemplo.com`, password: 'errada' });
    }
    expect((await login({ email: EMAIL, password: PASSWORD })).statusCode).toBe(429);
    expect((await login({ email: EMAIL, password: PASSWORD }, '203.0.113.11')).statusCode).toBe(
      200,
    );
  });
});

describe('GET /api/v1/admin/auth/session', () => {
  beforeEach(() => setup());

  async function loggedIn(): Promise<string> {
    return sessionCookie((await login({ email: EMAIL, password: PASSWORD })).headers['set-cookie']);
  }

  it('returns the user of the session, without e-mail', async () => {
    const response = await getSession(await loggedIn());
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ user: { displayName: 'Ana', isOperator: true } });
    expect(response.body).not.toContain(EMAIL);
  });

  it('responds 401 without cookie', async () => {
    const response = await getSession();
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('responds 401 and clears the cookie with an invalid token', async () => {
    const response = await getSession('token-inventado');
    expect(response.statusCode).toBe(401);
    expect(String(response.headers['set-cookie'])).toContain('Max-Age=0');
  });

  it('responds 401 after 12 h', async () => {
    const token = await loggedIn();
    clock.advance(USER_SESSION_TTL_MS);
    expect((await getSession(token)).statusCode).toBe(401);
  });
});

describe('POST /api/v1/admin/auth/logout', () => {
  beforeEach(() => setup());

  it('revokes the session and clears the cookie', async () => {
    const token = sessionCookie(
      (await login({ email: EMAIL, password: PASSWORD })).headers['set-cookie'],
    );
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/auth/logout',
      cookies: { [ADMIN_SESSION_COOKIE]: token },
    });

    expect(response.statusCode).toBe(204);
    expect(String(response.headers['set-cookie'])).toContain('Max-Age=0');
    expect((await getSession(token)).statusCode).toBe(401);
  });

  it('responds 204 even without a session', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/v1/admin/auth/logout' });
    expect(response.statusCode).toBe(204);
  });
});
