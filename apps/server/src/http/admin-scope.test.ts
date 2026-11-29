import { USER_SESSION_TTL_MS } from '@vuoo/domain';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app.js';
import { fakeClock, inMemoryUserAuth, testAppDependencies } from '../application/test-support.js';
import { ADMIN_PREFIX, getSessionUser, registerAdminScope } from './admin-scope.js';
import { ADMIN_SESSION_COOKIE } from './session-cookie.js';

const PASSWORD = 'strong-password-123';

/** Public administrative routes by decision (ADR-0005). Any other requires a session. */
const PUBLIC_ADMIN_ROUTES = new Set([
  `POST ${ADMIN_PREFIX}/auth/login`,
  `POST ${ADMIN_PREFIX}/auth/logout`,
]);

let clock: ReturnType<typeof fakeClock>;
let auth: ReturnType<typeof inMemoryUserAuth>;

beforeEach(async () => {
  clock = fakeClock();
  auth = inMemoryUserAuth(clock.now);
  await auth.localSignIn.createUser({
    email: 'ana@exemplo.com',
    displayName: 'Ana',
    password: PASSWORD,
    isOperator: true,
  });
});

/** The user-related app dependencies, sharing the in-memory repository of the test. */
const authDeps = () => ({ userSessions: auth.userSessions, localSignIn: auth.localSignIn });

async function loginToken(): Promise<string> {
  const result = await auth.localSignIn.signIn('ana@exemplo.com', PASSWORD);
  if (!result.ok) throw new Error('login should succeed');
  return result.token;
}

const withCookie = (token: string | undefined) =>
  token ? { cookies: { [ADMIN_SESSION_COOKIE]: token } } : {};

/** All routes registered under /api/v1/admin, from the Fastify route table. */
async function adminRoutes(app: FastifyInstance): Promise<{ method: string; url: string }[]> {
  await app.ready();
  const routes: { method: string; url: string }[] = [];
  for (const line of app.printRoutes({ commonPrefix: false }).split('\n')) {
    const match = /(\/\S*) \(([A-Z, ]+)\)/.exec(line);
    const [, path, methods] = match ?? [];
    if (!path?.startsWith(ADMIN_PREFIX) || !methods) continue;
    for (const method of methods.split(', ')) {
      if (PUBLIC_ADMIN_ROUTES.has(`${method} ${path}`)) continue;
      const url = path.replace(/:[^/]+/g, '019a0000-0000-7000-8000-000000000001');
      // Variations an attacker would try: trailing slash and query string.
      routes.push({ method, url }, { method, url: `${url}/` }, { method, url: `${url}?x=1` });
    }
  }
  return routes;
}

describe('every route under /api/v1/admin requires a session', () => {
  it('responds 401 without cookie and with an invalid, revoked or expired token, on each endpoint', async () => {
    const app = buildApp(
      testAppDependencies({
        ...authDeps(),
        cookies: { secure: false },
        now: clock.now,
      }),
    );
    const routes = await adminRoutes(app);
    expect(routes).toContainEqual({ method: 'GET', url: `${ADMIN_PREFIX}/auth/session` });

    const revoked = await loginToken();
    await auth.userSessions.end(revoked);
    const expired = await loginToken();
    clock.advance(USER_SESSION_TTL_MS);

    const credentials = { 'no cookie': undefined, invalid: 'token-invented', revoked, expired };
    for (const route of routes) {
      for (const [caso, token] of Object.entries(credentials)) {
        const response = await app.inject({
          method: route.method as 'GET',
          url: route.url,
          ...withCookie(token),
        });
        expect(response.statusCode, `${route.method} ${route.url} (${caso})`).toBe(401);
        if (route.method !== 'HEAD') {
          expect(response.json()).toMatchObject({ code: 'UNAUTHENTICATED' });
        }
      }
    }
  });

  it('unknown route under the prefix responds 401 without a session, without revealing which routes exist', async () => {
    const app = buildApp(testAppDependencies({ ...authDeps(), now: clock.now }));
    const anonymous = await app.inject({ method: 'GET', url: `${ADMIN_PREFIX}/nao-existe` });
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json()).toMatchObject({ code: 'UNAUTHENTICATED' });

    const authenticated = await app.inject({
      method: 'GET',
      url: `${ADMIN_PREFIX}/nao-existe`,
      ...withCookie(await loginToken()),
    });
    expect(authenticated.statusCode).toBe(404);
    expect(authenticated.json()).toEqual({
      code: 'INVALID_MESSAGE',
      message: 'The message is invalid',
    });
  });

  it('unknown route outside the prefix responds 404 in the {code, message} format', async () => {
    const app = buildApp(testAppDependencies(authDeps()));
    const response = await app.inject({ method: 'GET', url: '/api/v1/administrator' });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: 'INVALID_MESSAGE' });
  });

  it('duplicate session cookie (planted by another subdomain) does not authenticate', async () => {
    const app = buildApp(testAppDependencies({ ...authDeps(), now: clock.now }));
    const valid = await loginToken();
    const response = await app.inject({
      method: 'GET',
      url: `${ADMIN_PREFIX}/auth/session`,
      headers: {
        cookie: `${ADMIN_SESSION_COOKIE}=${await loginToken()}; ${ADMIN_SESSION_COOKIE}=${valid}`,
      },
    });
    expect(response.statusCode).toBe(401);
  });

  it('public routes remain accessible without a session', async () => {
    const app = buildApp(
      testAppDependencies({
        ...authDeps(),
        cookies: { secure: false },
      }),
    );
    const logout = await app.inject({ method: 'POST', url: `${ADMIN_PREFIX}/auth/logout` });
    expect(logout.statusCode).toBe(204);
    const login = await app.inject({
      method: 'POST',
      url: `${ADMIN_PREFIX}/auth/login`,
      payload: { email: 'ana@exemplo.com', password: PASSWORD },
    });
    expect(login.statusCode).toBe(200);
  });
});

describe('registerAdminScope', () => {
  let handlerCalls: number;
  let app: FastifyInstance;

  beforeEach(() => {
    handlerCalls = 0;
    app = Fastify();
    registerAdminScope(
      app,
      {
        userSessions: auth.userSessions,
        cookies: { secure: false },
        origins: { allowedOrigins: [] },
      },
      (scope) => {
        scope.post('/teste/rota', (request) => {
          handlerCalls++;
          return { userId: getSessionUser(request).id };
        });
      },
    );
  });

  const call = (token?: string) =>
    app.inject({
      method: 'POST',
      url: `${ADMIN_PREFIX}/teste/rota`,
      payload: { qualquer: 'coisa' },
      ...withCookie(token),
    });

  it('does not execute the handler without a valid session', async () => {
    expect((await call()).statusCode).toBe(401);
    expect((await call('token-inventado')).statusCode).toBe(401);
    expect(handlerCalls).toBe(0);
  });

  it('clears the cookie when the token is invalid', async () => {
    expect(String((await call('token-inventado')).headers['set-cookie'])).toContain('Max-Age=0');
  });

  it('delivers to the handler the user of the session', async () => {
    const response = await call(await loginToken());
    expect(response.statusCode).toBe(200);
    const [user] = auth.repository.users.values();
    expect(response.json()).toEqual({ userId: user?.id });
    expect(handlerCalls).toBe(1);
  });

  it('refuses the session of a user disabled after sign-in', async () => {
    const token = await loginToken();
    for (const user of auth.repository.users.values()) user.status = 'DISABLED';
    expect((await call(token)).statusCode).toBe(401);
    expect(handlerCalls).toBe(0);
  });

  it('getSessionUser fails loudly when the route is outside the scope', () => {
    expect(() => getSessionUser({} as FastifyRequest)).toThrow(/outside registerAdminScope/);
  });
});
