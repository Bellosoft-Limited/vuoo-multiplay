import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Writable } from 'node:stream';

import { USER_SESSION_TTL_MS } from '@vuoo/domain';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app.js';
import { createCiatecSignIn } from '../application/ciatec-sign-in.js';
import {
  fakeClock,
  inMemoryUserAuth,
  sequentialId,
  testAppDependencies,
  type FakeCiatecApi,
  type InMemoryUserRepository,
} from '../application/test-support.js';
import { createCiatecApiClient } from '../identity/ciatec-api.js';
import { loggerOptions } from '../logger.js';
import { hashToken } from '../security/tokens.js';
import { ADMIN_SESSION_COOKIE } from './session-cookie.js';

const EMAIL = 'ana@exemplo.com';
const PASSWORD = 'SenhaForte1';

let api: FakeCiatecApi;
let repository: InMemoryUserRepository;
let clock: ReturnType<typeof fakeClock>;
let app: FastifyInstance;

function setup() {
  clock = fakeClock();
  const auth = inMemoryUserAuth(clock.now);
  ({ repository, ciatecApi: api } = auth);
  api.addAccount({ id: 'api-42', email: EMAIL, name: 'Ana', role: 'ADMIN' }, PASSWORD);
  app = buildApp(
    testAppDependencies({
      userSessions: auth.userSessions,
      localSignIn: auth.localSignIn,
      ciatecSignIn: auth.ciatecSignIn,
      now: clock.now,
    }),
  );
  return auth;
}

const post = (url: string, payload: object, remoteAddress = '203.0.113.10') =>
  app.inject({ method: 'POST', url, payload, remoteAddress });
const signIn = (body: object, remoteAddress?: string) =>
  post('/api/v1/auth/sign-in', body, remoteAddress);
const signUp = (body: object, remoteAddress?: string) =>
  post('/api/v1/auth/sign-up', body, remoteAddress);

function sessionCookie(setCookie: string | string[] | undefined): string {
  const header = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  const match = new RegExp(`${ADMIN_SESSION_COOKIE}=([^;]*)`).exec(header ?? '');
  if (!match?.[1]) throw new Error('session cookie missing');
  return match[1];
}

describe('POST /api/v1/auth/sign-in', () => {
  beforeEach(() => {
    setup();
  });

  it('signs a CIATEC account in with the same session cookie as the local provider', async () => {
    const response = await signIn({ email: EMAIL, password: PASSWORD });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      user: { id: expect.any(String) as string, displayName: 'Ana', isOperator: true },
      expiresAt: new Date(clock.now().getTime() + USER_SESSION_TTL_MS).toISOString(),
    });
    const setCookie = String(response.headers['set-cookie']);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain(`Max-Age=${String(USER_SESSION_TTL_MS / 1000)}`);
    const token = sessionCookie(response.headers['set-cookie']);
    expect(repository.sessions.has(hashToken(token))).toBe(true);

    const session = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/auth/session',
      cookies: { [ADMIN_SESSION_COOKIE]: token },
    });
    expect(session.statusCode).toBe(200);
    expect(session.json()).toEqual(response.json());
  });

  it('sends no CIATEC token, e-mail or password to the browser', async () => {
    const response = await signIn({ email: EMAIL, password: PASSWORD });
    const everything = `${JSON.stringify(response.headers)}${response.body}`;
    expect(everything).not.toContain('ciatec-access');
    expect(everything).not.toContain('ciatec-refresh');
    expect(everything).not.toContain(EMAIL);
    expect(everything).not.toContain(PASSWORD);
    expect(everything).not.toContain('api-42');
    expect(api.liveRefreshTokens.size).toBe(0);
  });

  it.each([
    ['wrong password', () => ({ email: EMAIL, password: 'Wrong1234' }), 401, 'INVALID_CREDENTIALS'],
    [
      'guest account',
      () => ({ email: 'guest-1@guest.ciatec.org', password: PASSWORD }),
      403,
      'GUEST_ACCOUNT_NOT_ALLOWED',
    ],
    [
      'outage',
      () => {
        api.failure = 'UNAVAILABLE';
        return { email: EMAIL, password: PASSWORD };
      },
      503,
      'IDENTITY_PROVIDER_UNAVAILABLE',
    ],
    ['invalid body', () => ({ email: 'ana', password: PASSWORD }), 400, 'INVALID_MESSAGE'],
    [
      'unknown field',
      () => ({ email: EMAIL, password: PASSWORD, role: 'ADMIN' }),
      400,
      'INVALID_MESSAGE',
    ],
  ])('%s → %i %s, without cookie', async (_case, body, status, code) => {
    const response = await signIn(body());
    expect(response.statusCode).toBe(status);
    expect(response.json<{ code: string }>().code).toBe(code);
    expect(response.headers['set-cookie']).toBeUndefined();
  });

  it('asks to retry later when the provider is unavailable', async () => {
    api.failure = 'UNAVAILABLE';
    const response = await signIn({ email: EMAIL, password: PASSWORD });
    expect(response.headers['retry-after']).toBe('30');
  });

  it('refuses a disabled user with 403 FORBIDDEN', async () => {
    await signIn({ email: EMAIL, password: PASSWORD });
    for (const user of repository.users.values()) user.status = 'DISABLED';
    const response = await signIn({ email: EMAIL, password: PASSWORD });
    expect(response.statusCode).toBe(403);
    expect(response.json<{ code: string }>().code).toBe('FORBIDDEN');
  });

  it('refuses a foreign origin before calling the API', async () => {
    api.failure = 'UNAVAILABLE';
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/sign-in',
      payload: { email: EMAIL, password: PASSWORD },
      headers: { origin: 'https://evil.example' },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json<{ code: string }>().code).toBe('FORBIDDEN');
  });
});

describe('POST /api/v1/auth/sign-up', () => {
  beforeEach(() => {
    setup();
  });

  it('creates the CIATEC account and answers 201 with the session', async () => {
    const response = await signUp({
      email: 'bia@exemplo.com',
      password: PASSWORD,
      displayName: 'Bia',
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ user: { displayName: 'Bia', isOperator: false } });
    expect(sessionCookie(response.headers['set-cookie'])).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it.each([
    [{ email: EMAIL, password: PASSWORD, displayName: 'Ana' }, 409, 'EMAIL_IN_USE'],
    [{ email: 'bia@exemplo.com', password: 'fraca', displayName: 'Bia' }, 422, 'WEAK_PASSWORD'],
    [
      { email: 'x@guest.ciatec.org', password: PASSWORD, displayName: 'X' },
      403,
      'GUEST_ACCOUNT_NOT_ALLOWED',
    ],
    [{ email: 'bia@exemplo.com', password: PASSWORD, displayName: ' ' }, 400, 'INVALID_MESSAGE'],
  ])('%o → %i %s', async (body, status, code) => {
    const response = await signUp(body);
    expect(response.statusCode).toBe(status);
    expect(response.json<{ code: string }>().code).toBe(code);
    expect(response.headers['set-cookie']).toBeUndefined();
  });
});

describe('sign-in attempt limit (ADR-0005)', () => {
  beforeEach(() => {
    setup();
  });

  it('5 attempts per minute per IP, shared by both providers and by sign-up', async () => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await post('/api/v1/admin/auth/login', {
        email: `l${String(attempt)}@exemplo.com`,
        password: 'x',
      });
    }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await signIn({ email: `c${String(attempt)}@exemplo.com`, password: 'x' });
    }
    await signUp({ email: 'u@exemplo.com', password: PASSWORD, displayName: 'U' });

    const sixth = await signIn({ email: EMAIL, password: PASSWORD });
    expect(sixth.statusCode).toBe(429);
    expect(sixth.json<{ code: string }>().code).toBe('RATE_LIMITED');
    expect(sixth.headers['retry-after']).toBeDefined();

    clock.advance(60_001);
    expect((await signIn({ email: EMAIL, password: PASSWORD })).statusCode).toBe(200);
  });

  it('wrong passwords from other addresses do not lock the e-mail owner out (ADR-0005)', async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await signIn({ email: EMAIL, password: 'Wrong1234' }, `198.51.100.${String(attempt)}`);
    }
    const owner = await signIn({ email: EMAIL, password: PASSWORD }, '198.51.100.99');
    expect(owner.statusCode).toBe(200);
  });

  it('caps the attempts against one e-mail from all addresses together at 30 per minute', async () => {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      await signIn({ email: EMAIL, password: 'Wrong1234' }, `198.51.100.${String(attempt)}`);
    }
    const next = await signIn(
      { email: ` ${EMAIL.toUpperCase()} `, password: PASSWORD },
      '198.51.100.99',
    );
    expect(next.statusCode).toBe(429);
  });
});

// The whole path with the real HTTP client against an in-process api.ciatec.org, capturing the logs.
describe('no secret in logs or responses (real client, fake api.ciatec.org)', () => {
  const ACCESS = 'eyJhbGciOiJIUzI1NiJ9.access-token-secret';
  const REFRESH = 'opaque-refresh-token-secret';
  let fakeApi: Server;
  let apiUrl: string;
  let apiMode: 'ok' | 'down' = 'ok';
  const revoked: unknown[] = [];

  beforeAll(async () => {
    fakeApi = createServer((request, response) => {
      let text = '';
      request.on('data', (chunk) => (text += String(chunk)));
      request.on('end', () => {
        if (apiMode === 'down') {
          response.writeHead(502);
          response.end(`upstream failed for ${text}`);
          return;
        }
        response.setHeader('content-type', 'application/json');
        if (request.url === '/api/v1/auth/login') {
          response.end(JSON.stringify({ user: {}, accessToken: ACCESS, refreshToken: REFRESH }));
        } else if (request.url === '/api/v1/auth/me') {
          response.end(JSON.stringify({ id: 'api-7', email: EMAIL, name: 'Ana', role: 'PLAYER' }));
        } else {
          revoked.push(JSON.parse(text));
          response.writeHead(204);
          response.end();
        }
      });
    });
    await new Promise<void>((resolve) => fakeApi.listen(0, '127.0.0.1', resolve));
    apiUrl = `http://127.0.0.1:${String((fakeApi.address() as AddressInfo).port)}/api/v1`;
  });

  afterAll(async () => {
    await new Promise((resolve) => fakeApi.close(resolve));
  });

  afterEach(() => {
    apiMode = 'ok';
  });

  function appWithLogCapture() {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk: Buffer, _encoding, done) {
        lines.push(chunk.toString());
        done();
      },
    });
    const auth = inMemoryUserAuth();
    const ciatecSignIn = createCiatecSignIn({
      api: createCiatecApiClient({ baseUrl: apiUrl }),
      users: auth.repository,
      sessions: auth.userSessions,
      generateId: sequentialId,
      now: () => new Date(),
    });
    const options = loggerOptions({ LOG_LEVEL: 'trace' });
    const logged = buildApp(
      testAppDependencies({ userSessions: auth.userSessions, ciatecSignIn }),
      { logger: { ...(typeof options === 'object' ? options : {}), stream } },
    );
    return { logged, lines, repository: auth.repository };
  }

  it('signs in, revokes the refresh token and keeps password and tokens out of logs and responses', async () => {
    const { logged, lines, repository: stored } = appWithLogCapture();
    const response = await logged.inject({
      method: 'POST',
      url: '/api/v1/auth/sign-in',
      payload: { email: EMAIL, password: PASSWORD },
    });

    expect(response.statusCode).toBe(200);
    expect(revoked).toContainEqual({ refreshToken: REFRESH });
    const everything = `${lines.join('')}${JSON.stringify(response.headers)}${response.body}`;
    for (const secret of [PASSWORD, ACCESS, REFRESH, EMAIL]) {
      expect(everything).not.toContain(secret);
    }
    expect(lines.join('')).toContain('"provider":"ciatec"');
    expect(JSON.stringify([...stored.users.values(), ...stored.identities.values()])).not.toMatch(
      /access-token-secret|refresh-token-secret|@exemplo/,
    );
  });

  it('an outage answers 503 without leaking the upstream body or the password', async () => {
    apiMode = 'down';
    const { logged, lines } = appWithLogCapture();
    const response = await logged.inject({
      method: 'POST',
      url: '/api/v1/auth/sign-in',
      payload: { email: EMAIL, password: PASSWORD },
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      code: 'IDENTITY_PROVIDER_UNAVAILABLE',
      message: 'The sign-in service is unavailable',
    });
    const everything = `${lines.join('')}${response.body}`;
    expect(everything).not.toContain(PASSWORD);
    expect(everything).not.toContain('upstream failed');
  });
});
