import { Writable } from 'node:stream';

import { DrizzleQueryError } from 'drizzle-orm/errors';
import { describe, expect, it } from 'vitest';

import { buildApp } from './app.js';
import { inMemoryUserAuth, testAppDependencies } from './application/test-support.js';
import { loggerOptions, safeError } from './logger.js';

const EMAIL = 'ana@exemplo.com';
const PASSWORD_HASH = '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNo';

function queryError() {
  const pgError = Object.assign(new Error('violates check constraint'), {
    code: '23514',
    detail: `Failing row contains (${EMAIL}, ${PASSWORD_HASH}).`,
  });
  return new DrizzleQueryError(
    'insert into "local_accounts" values ($1, $2)',
    [EMAIL, PASSWORD_HASH],
    pgError,
  );
}

describe('safeError', () => {
  it('discards parameters, SQL and detail of database errors, keeping the code', () => {
    const serialized = JSON.stringify(safeError(queryError()));
    expect(serialized).not.toContain(EMAIL);
    expect(serialized).not.toContain(PASSWORD_HASH);
    expect(serialized).not.toContain('insert into');
    expect(safeError(queryError())).toMatchObject({
      type: 'Error',
      message: 'Failure in database query',
      code: '23514',
    });
  });

  it('discards extra properties of common errors', () => {
    const error = Object.assign(new Error('failed'), { detail: EMAIL, code: 'X1' });
    expect(safeError(error)).toEqual({
      type: 'Error',
      message: 'failed',
      code: 'X1',
      stack: error.stack,
    });
  });
});

describe('unhandled error log', () => {
  it('does not record e-mail or hash when the database query fails at login', async () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk: Buffer, _encoding, done) {
        lines.push(chunk.toString());
        done();
      },
    });
    const { repository, localSignIn } = inMemoryUserAuth();
    repository.findAccountByEmail = () => Promise.reject(queryError());
    const options = loggerOptions({ LOG_LEVEL: 'info' });
    const app = buildApp(testAppDependencies({ localSignIn }), {
      logger: { ...(typeof options === 'object' ? options : {}), stream },
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/auth/login',
      payload: { email: EMAIL, password: 'strong-password-123' },
    });

    expect(response.statusCode).toBe(500);
    const log = lines.join('');
    expect(log).toContain('Failure in database query');
    expect(log).toContain('23514');
    expect(log).not.toContain(EMAIL);
    expect(log).not.toContain(PASSWORD_HASH);
    expect(log).not.toContain('strong-password-123');
  });
});
