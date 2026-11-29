import { describe, expect, it } from 'vitest';
import {
  localSignInRequestSchema,
  localUserCreateInputSchema,
  meetsCiatecPasswordPolicy,
  signInRequestSchema,
  signUpRequestSchema,
  userSessionResponseSchema,
} from './auth.js';

describe('localSignInRequestSchema', () => {
  it('accepts e-mail and password, removing spaces from the e-mail', () => {
    const parsed = localSignInRequestSchema.parse({ email: ' ana@exemplo.com ', password: 'x' });
    expect(parsed).toEqual({ email: 'ana@exemplo.com', password: 'x' });
  });

  it.each([
    ['invalid e-mail', { email: 'ana', password: 'x' }],
    ['empty password', { email: 'ana@exemplo.com', password: '' }],
    ['password too long', { email: 'ana@exemplo.com', password: 'x'.repeat(1025) }],
    ['unknown field', { email: 'ana@exemplo.com', password: 'x', role: 'root' }],
    ['no password', { email: 'ana@exemplo.com' }],
  ])('rejects %s', (_case, body) => {
    expect(localSignInRequestSchema.safeParse(body).success).toBe(false);
  });
});

describe('userSessionResponseSchema', () => {
  it('carries no token, e-mail or provider subject: the token only travels in the cookie', () => {
    const parsed = userSessionResponseSchema.parse({
      user: {
        id: '019a5b3e-7c1d-7a00-8000-000000000001',
        displayName: 'Ana',
        isOperator: true,
        email: 'ana@exemplo.com',
        subject: '42',
      },
      expiresAt: '2026-11-06T22:00:00.000Z',
      token: 'must-not-pass',
    });
    expect(parsed).toEqual({
      user: { id: '019a5b3e-7c1d-7a00-8000-000000000001', displayName: 'Ana', isOperator: true },
      expiresAt: '2026-11-06T22:00:00.000Z',
    });
  });
});

describe('localUserCreateInputSchema', () => {
  const valid = { email: 'ana@exemplo.com', displayName: 'Ana', password: 'strong-password-123' };

  it('accepts valid input', () => {
    expect(localUserCreateInputSchema.safeParse(valid).success).toBe(true);
  });

  it('requires a password of at least 12 characters', () => {
    expect(
      localUserCreateInputSchema.safeParse({ ...valid, password: 'short-11chr' }).success,
    ).toBe(false);
  });

  it('requires a display name of at most 100 characters', () => {
    expect(localUserCreateInputSchema.safeParse({ ...valid, displayName: '  ' }).success).toBe(
      false,
    );
    expect(
      localUserCreateInputSchema.safeParse({ ...valid, displayName: 'x'.repeat(101) }).success,
    ).toBe(false);
  });
});

describe('signInRequestSchema', () => {
  it('accepts e-mail and password, removing spaces from the e-mail', () => {
    expect(signInRequestSchema.parse({ email: ' ana@exemplo.com ', password: 'x' })).toEqual({
      email: 'ana@exemplo.com',
      password: 'x',
    });
  });

  it.each([
    ['invalid e-mail', { email: 'ana', password: 'x' }],
    ['empty password', { email: 'ana@exemplo.com', password: '' }],
    ['unknown field', { email: 'ana@exemplo.com', password: 'x', provider: 'local' }],
  ])('rejects %s', (_case, body) => {
    expect(signInRequestSchema.safeParse(body).success).toBe(false);
  });
});

describe('signUpRequestSchema', () => {
  const valid = { email: 'ana@exemplo.com', password: 'SenhaForte1', displayName: ' Ana ' };

  it('accepts valid input and trims the display name', () => {
    expect(signUpRequestSchema.parse(valid)).toEqual({ ...valid, displayName: 'Ana' });
  });

  it.each([
    ['blank display name', { ...valid, displayName: '   ' }],
    ['display name above 100 characters', { ...valid, displayName: 'x'.repeat(101) }],
    ['unknown field', { ...valid, role: 'ADMIN' }],
    ['no password', { email: valid.email, displayName: 'Ana' }],
  ])('rejects %s', (_case, body) => {
    expect(signUpRequestSchema.safeParse(body).success).toBe(false);
  });
});

describe('meetsCiatecPasswordPolicy', () => {
  it.each([
    ['SenhaForte1', true],
    ['\u00C1bcdefg1', true],
    ['Short1A', false],
    ['senhaforte1', false],
    ['SenhaForte', false],
  ])('%s → %s', (password, expected) => {
    expect(meetsCiatecPasswordPolicy(password)).toBe(expected);
  });
});
