import type { UserId, RoomId, RoomSessionId } from '@vuoo/domain';
import { describe, expect, it } from 'vitest';

import { hashToken } from '../security/tokens.js';
import { AdminRealtimeCredentialStore } from './admin-realtime-credential.js';

const grant = {
  administratorId: '019a0000-0000-7000-8000-0000000000a1' as UserId,
  roomId: '019a0000-0000-7000-8000-00000000c001' as RoomId,
  roomSessionId: '019a0000-0000-7000-8000-00000000c0ff' as RoomSessionId,
};

function store(ttlMs = 60_000, maxEntries?: number) {
  let now = Date.UTC(2026, 10, 6, 10);
  const credentials = new AdminRealtimeCredentialStore({ ttlMs, now: () => now, maxEntries });
  return {
    credentials,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('AdminRealtimeCredentialStore (ADR-0004)', () => {
  it('issues a 32-byte base64url token and stores only the hash', () => {
    const { credentials } = store();
    const { token, expiresAt } = credentials.issue(grant);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(expiresAt.toISOString()).toBe('2026-11-06T10:01:00.000Z');
    expect(credentials.consume(token)).toBeUndefined();
  });

  it('is single use', () => {
    const { credentials } = store();
    const { token } = credentials.issue(grant);
    expect(credentials.consume(hashToken(token))).toEqual(grant);
    expect(credentials.consume(hashToken(token))).toBeUndefined();
  });

  it('reserved stays unavailable; returned becomes valid again; ended does not come back', () => {
    const { credentials } = store();
    const hash = hashToken(credentials.issue(grant).token);
    expect(credentials.claim(hash)).toEqual(grant);
    expect(credentials.claim(hash)).toBeUndefined();
    credentials.release(hash);
    expect(credentials.claim(hash)).toEqual(grant);
    credentials.finish(hash);
    credentials.release(hash);
    expect(credentials.claim(hash)).toBeUndefined();
  });

  it('revoked during the reservation does not come back when returned', () => {
    const { credentials } = store();
    const hash = hashToken(credentials.issue(grant).token);
    expect(credentials.claim(hash)).toEqual(grant);
    credentials.revokeSession(grant.roomSessionId);
    credentials.release(hash);
    expect(credentials.claim(hash)).toBeUndefined();
  });

  it('is valid until the last millisecond before the TTL and expires at its end', () => {
    const { credentials, advance } = store(60_000);
    const first = credentials.issue(grant).token;
    const second = credentials.issue(grant).token;
    advance(59_999);
    expect(credentials.consume(hashToken(first))).toEqual(grant);
    advance(1);
    expect(credentials.consume(hashToken(second))).toBeUndefined();
  });

  it('revoking the session invalidates its credentials, and only its own', () => {
    const { credentials } = store();
    const mine = credentials.issue(grant).token;
    const other = credentials.issue({
      ...grant,
      roomSessionId: '019a0000-0000-7000-8000-00000000c100' as RoomSessionId,
    }).token;
    credentials.revokeSession(grant.roomSessionId);
    expect(credentials.consume(hashToken(mine))).toBeUndefined();
    expect(credentials.consume(hashToken(other))).toBeDefined();
  });

  it('descarta as expiradas ao emitir', () => {
    const { credentials, advance } = store(1_000);
    credentials.issue(grant);
    credentials.issue(grant);
    advance(1_000);
    credentials.issue(grant);
    expect(credentials.size).toBe(1);
  });

  it('respects the memory limit by discarding the oldest ones', () => {
    const { credentials } = store(60_000, 2);
    const oldest = credentials.issue(grant).token;
    const middle = credentials.issue(grant).token;
    const newest = credentials.issue(grant).token;
    expect(credentials.size).toBe(2);
    expect(credentials.consume(hashToken(oldest))).toBeUndefined();
    expect(credentials.consume(hashToken(middle))).toEqual(grant);
    expect(credentials.consume(hashToken(newest))).toEqual(grant);
  });
});
