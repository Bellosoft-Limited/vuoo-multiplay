import { describe, expect, it } from 'vitest';
import {
  IDENTITY_PROVIDERS,
  USER_SESSION_TTL_MS,
  isUserSessionActive,
  normalizeEmail,
  userSessionExpiresAt,
} from './user.js';

describe('normalizeEmail', () => {
  it('trims spaces and converts to lowercase', () => {
    expect(normalizeEmail('  Ana.Silva@Exemplo.COM ')).toBe('ana.silva@exemplo.com');
  });
});

describe('identity providers', () => {
  it('are the local accounts and the CIATEC API (ADR-0005)', () => {
    expect(IDENTITY_PROVIDERS).toEqual(['local', 'ciatec']);
  });
});

describe('user session', () => {
  const createdAt = new Date('2026-11-06T10:00:00Z');
  const expiresAt = userSessionExpiresAt(createdAt);

  it('expires 12 h after creation (ADR-0005)', () => {
    expect(USER_SESSION_TTL_MS).toBe(12 * 60 * 60 * 1000);
    expect(expiresAt.toISOString()).toBe('2026-11-06T22:00:00.000Z');
  });

  it('is active before expiry and without revocation', () => {
    expect(isUserSessionActive({ expiresAt, revokedAt: null }, createdAt)).toBe(true);
  });

  it('is no longer active at the expiry instant', () => {
    expect(isUserSessionActive({ expiresAt, revokedAt: null }, expiresAt)).toBe(false);
  });

  it('is no longer active when revoked (sign-out)', () => {
    expect(isUserSessionActive({ expiresAt, revokedAt: createdAt }, createdAt)).toBe(false);
  });
});
