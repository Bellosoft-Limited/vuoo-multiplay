import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createCiatecApiClient } from './ciatec-api.js';

// The client against an in-process HTTP server that plays api.ciatec.org (game-shared/AUTH.md).

interface Recorded {
  method: string;
  url: string;
  authorization: string | undefined;
  body: unknown;
}

type Handler = (request: Recorded, response: ServerResponse) => void;

let server: Server;
let baseUrl: string;
let handler: Handler;
let recorded: Recorded[];

function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  let text = '';
  for await (const chunk of request) text += String(chunk);
  return text === '' ? undefined : JSON.parse(text);
}

beforeAll(async () => {
  server = createServer((request, response) => {
    void readBody(request).then((body) => {
      const entry = {
        method: request.method ?? '',
        url: request.url ?? '',
        authorization: request.headers.authorization,
        body,
      };
      recorded.push(entry);
      handler(entry, response);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/api/v1`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  recorded = [];
  handler = (_request, response) => {
    json(response, 500, { success: false, code: 'INTERNAL', message: 'x' });
  };
});

const client = (timeoutMs = 2000) => createCiatecApiClient({ baseUrl: `${baseUrl}/`, timeoutMs });
const TOKENS = { accessToken: 'access-jwt', refreshToken: 'refresh-opaque' };
const USER = {
  id: '3f1c0b8e-0000-4000-8000-000000000001',
  email: 'ana@exemplo.com',
  name: 'Ana',
  role: 'PLAYER',
  createdAt: '2026-01-15T12:00:00+00:00',
};

describe('login', () => {
  it('posts the credentials as JSON to /auth/login and returns only the tokens', async () => {
    handler = (_request, response) => {
      json(response, 200, { user: USER, ...TOKENS });
    };
    const result = await client().login({ email: 'ana@exemplo.com', password: 'SenhaForte1' });

    expect(result).toEqual({ ok: true, value: TOKENS });
    expect(recorded).toEqual([
      {
        method: 'POST',
        url: '/api/v1/auth/login',
        authorization: undefined,
        body: { email: 'ana@exemplo.com', password: 'SenhaForte1' },
      },
    ]);
  });

  it.each([400, 401, 422])('maps %i to INVALID_CREDENTIALS', async (status) => {
    handler = (_request, response) => {
      json(response, status, { success: false, code: 'INVALID_CREDENTIALS', message: 'x' });
    };
    expect(await client().login({ email: 'a@b.co', password: 'x' })).toEqual({
      ok: false,
      reason: 'INVALID_CREDENTIALS',
    });
  });

  it.each([403, 404, 429, 500, 502, 503])('maps %i to UNAVAILABLE', async (status) => {
    handler = (_request, response) => {
      json(response, status, { success: false, code: 'X', message: 'x' });
    };
    expect(await client().login({ email: 'a@b.co', password: 'x' })).toEqual({
      ok: false,
      reason: 'UNAVAILABLE',
    });
  });

  it('a 200 without tokens or with a body that is not JSON is UNAVAILABLE', async () => {
    handler = (_request, response) => {
      json(response, 200, { user: USER });
    };
    expect((await client().login({ email: 'a@b.co', password: 'x' })).ok).toBe(false);
    handler = (_request, response) => {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end('<html>maintenance</html>');
    };
    expect(await client().login({ email: 'a@b.co', password: 'x' })).toEqual({
      ok: false,
      reason: 'UNAVAILABLE',
    });
  });

  it('gives up after the timeout', async () => {
    handler = () => {
      // Never answers.
    };
    const started = Date.now();
    expect(await client(100).login({ email: 'a@b.co', password: 'x' })).toEqual({
      ok: false,
      reason: 'UNAVAILABLE',
    });
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it('does not follow a redirect, so the password is posted only to the configured origin', async () => {
    handler = (request, response) => {
      if (request.url.startsWith('/elsewhere')) {
        json(response, 200, { user: USER, ...TOKENS });
        return;
      }
      response.writeHead(307, { location: '/elsewhere/auth/login' });
      response.end();
    };
    expect(await client().login({ email: 'a@b.co', password: 'x' })).toEqual({
      ok: false,
      reason: 'UNAVAILABLE',
    });
    expect(recorded.map((request) => request.url)).toEqual(['/api/v1/auth/login']);
  });

  it('a network failure is UNAVAILABLE', async () => {
    const closed = createCiatecApiClient({ baseUrl: 'http://127.0.0.1:1/api/v1', timeoutMs: 1000 });
    expect(await closed.login({ email: 'a@b.co', password: 'x' })).toEqual({
      ok: false,
      reason: 'UNAVAILABLE',
    });
  });
});

describe('register', () => {
  it('posts email, password and name to /auth/register', async () => {
    handler = (_request, response) => {
      json(response, 201, { user: USER, ...TOKENS });
    };
    const account = { email: 'ana@exemplo.com', password: 'SenhaForte1', name: 'Ana' };
    expect(await client().register(account)).toEqual({ ok: true, value: TOKENS });
    expect(recorded[0]).toMatchObject({
      method: 'POST',
      url: '/api/v1/auth/register',
      body: account,
    });
  });

  it.each([
    [409, 'EMAIL_IN_USE'],
    [422, 'WEAK_PASSWORD'],
    [400, 'WEAK_PASSWORD'],
    [401, 'UNAVAILABLE'],
    [500, 'UNAVAILABLE'],
  ])('maps %i to %s', async (status, reason) => {
    handler = (_request, response) => {
      json(response, status, { success: false, code: 'EMAIL_IN_USE', message: 'x' });
    };
    expect(await client().register({ email: 'a@b.co', password: 'x', name: 'A' })).toEqual({
      ok: false,
      reason,
    });
  });
});

describe('me', () => {
  it('sends the access token as Bearer and reads id, email, name and role', async () => {
    handler = (_request, response) => {
      json(response, 200, USER);
    };
    expect(await client().me('access-jwt')).toEqual({
      ok: true,
      value: { id: USER.id, email: USER.email, name: USER.name, role: USER.role },
    });
    expect(recorded[0]).toMatchObject({
      method: 'GET',
      url: '/api/v1/auth/me',
      authorization: 'Bearer access-jwt',
    });
  });

  it.each([
    ['401', 401, { success: false, code: 'UNAUTHORIZED', message: 'x' }],
    ['a user without id', 200, { ...USER, id: undefined }],
    ['a user without role', 200, { ...USER, role: undefined }],
  ])('%s is UNAVAILABLE', async (_case, status, body) => {
    handler = (_request, response) => {
      json(response, status, body);
    };
    expect(await client().me('access-jwt')).toEqual({ ok: false, reason: 'UNAVAILABLE' });
  });
});

describe('revokeRefreshToken', () => {
  it('posts that refresh token to /auth/logout with the access token', async () => {
    handler = (_request, response) => {
      response.writeHead(204);
      response.end();
    };
    expect(await client().revokeRefreshToken(TOKENS)).toBe(true);
    expect(recorded).toEqual([
      {
        method: 'POST',
        url: '/api/v1/auth/logout',
        authorization: 'Bearer access-jwt',
        body: { refreshToken: 'refresh-opaque' },
      },
    ]);
  });

  it('reports false on an error status or a network failure', async () => {
    handler = (_request, response) => {
      json(response, 403, { success: false, code: 'X', message: 'x' });
    };
    expect(await client().revokeRefreshToken(TOKENS)).toBe(false);
    const closed = createCiatecApiClient({ baseUrl: 'http://127.0.0.1:1/api/v1', timeoutMs: 1000 });
    expect(await closed.revokeRefreshToken(TOKENS)).toBe(false);
  });
});
