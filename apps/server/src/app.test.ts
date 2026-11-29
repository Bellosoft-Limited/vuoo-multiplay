import { describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { inMemoryUserAuth, testAppDependencies } from './application/test-support.js';

describe('HTTP error handling', () => {
  const login = (app: ReturnType<typeof buildApp>, payload: string, contentType: string) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/admin/auth/login',
      payload,
      headers: { 'content-type': contentType },
    });

  it('unexpected failure becomes 500 INTERNAL_ERROR, without internal details', async () => {
    const { repository, localSignIn } = inMemoryUserAuth();
    repository.findAccountByEmail = () =>
      Promise.reject(new Error('connect ECONNREFUSED 10.0.0.5:5432'));
    const app = buildApp(testAppDependencies({ localSignIn }));

    const response = await login(
      app,
      '{"email":"ana@exemplo.com","password":"x"}',
      'application/json',
    );
    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({
      code: 'INTERNAL_ERROR',
      message: 'An internal error occurred',
    });
    expect(response.body).not.toContain('10.0.0.5');
  });

  it.each([
    ['JSON malformado', '{"email":', 'application/json', 400],
    ['Unsupported Content-Type', 'email=a&password=b', 'application/x-www-form-urlencoded', 415],
    [
      'body above the limit',
      JSON.stringify({ email: 'a@b.com', password: 'x'.repeat(5000) }),
      'application/json',
      413,
    ],
  ])('%s responds in the {code, message} format', async (_caso, payload, contentType, status) => {
    const response = await login(buildApp(testAppDependencies()), payload, contentType);
    expect(response.statusCode).toBe(status);
    expect(response.json()).toEqual({ code: 'INVALID_MESSAGE', message: 'The message is invalid' });
  });
});

describe('GET /api/health', () => {
  it('responds 200 when the database is available', async () => {
    const app = buildApp(testAppDependencies());
    const response = await app.inject({ method: 'GET', url: '/api/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });

  it('responds 503 with a stable code, without internal details, when the database fails', async () => {
    const app = buildApp(
      testAppDependencies({
        checkDatabase: () => Promise.reject(new Error('connect ECONNREFUSED 10.0.0.5:5432')),
      }),
    );
    const response = await app.inject({ method: 'GET', url: '/api/health' });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      code: 'DATABASE_UNAVAILABLE',
      message: 'Database unavailable',
    });
  });
});
