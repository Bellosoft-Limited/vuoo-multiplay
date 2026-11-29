import type { UserId, RoomId, RoomSessionId } from '@vuoo/domain';

import { generateToken, hashToken } from '../security/tokens.js';
import type { RoomRecord } from './rooms.js';

// Administrator credential for realtime (ADR-0004): short-lived, single-use, bound to the
// room owner and the active session. Only the hash stays in memory; the plain token leaves once, in the response.

export interface AdminRoomSession {
  room: RoomRecord;
  /** The room's ACTIVE session, if any. */
  activeSession: { id: RoomSessionId; sequenceNumber: number } | undefined;
}

export interface AdminRoomSessionLookup {
  /** The administrator's room (`created_by` filter); another administrator's room is indistinguishable from a missing one (ADR-0003). */
  findRoomWithActiveSession(
    administratorId: UserId,
    roomId: RoomId,
  ): Promise<AdminRoomSession | undefined>;
}

export interface AdminRealtimeGrant {
  administratorId: UserId;
  roomId: RoomId;
  roomSessionId: RoomSessionId;
}

/**
 * Administrator credentials held in memory, keyed by hash, with a TTL and single use. Single process in the MVP (ADR-0007):
 * no table is needed, and reissuing is cheap. A server restart only forces a new request.
 */
export class AdminRealtimeCredentialStore {
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly maxEntries: number;
  private readonly byHash = new Map<
    string,
    AdminRealtimeGrant & { expiresAt: number; claimed: boolean }
  >();

  constructor(options: { ttlMs: number; now?: () => number; maxEntries?: number }) {
    this.ttlMs = options.ttlMs;
    this.now = options.now ?? Date.now;
    this.maxEntries = options.maxEntries ?? 10_000;
  }

  get size(): number {
    return this.byHash.size;
  }

  issue(grant: AdminRealtimeGrant): { token: string; expiresAt: Date } {
    const now = this.now();
    this.sweep(now);
    // Memory limit: discards the oldest entries (inserted in time order).
    for (const key of this.byHash.keys()) {
      if (this.byHash.size < this.maxEntries) break;
      this.byHash.delete(key);
    }
    const token = generateToken();
    const expiresAt = now + this.ttlMs;
    this.byHash.set(hashToken(token), { ...grant, expiresAt, claimed: false });
    return { token, expiresAt: new Date(expiresAt) };
  }

  /**
   * Reserves the grant for an authentication in progress: another attempt with the same token does not
   * get it (single use), but `release` gives it back if the lookup fails. Expired, already used or
   * reserved is `undefined`.
   */
  claim(tokenHash: string): AdminRealtimeGrant | undefined {
    const entry = this.byHash.get(tokenHash);
    if (!entry || entry.claimed) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.byHash.delete(tokenHash);
      return undefined;
    }
    entry.claimed = true;
    return {
      administratorId: entry.administratorId,
      roomId: entry.roomId,
      roomSessionId: entry.roomSessionId,
    };
  }

  /** The authentication ended with a definitive response: the grant is no longer valid. */
  finish(tokenHash: string): void {
    this.byHash.delete(tokenHash);
  }

  /** The authentication failed without a response (e.g. database down): the grant comes back, unless it was revoked. */
  release(tokenHash: string): void {
    const entry = this.byHash.get(tokenHash);
    if (entry) entry.claimed = false;
  }

  /** Reserves and ends the grant at once; expired or already used is `undefined`. */
  consume(tokenHash: string): AdminRealtimeGrant | undefined {
    const grant = this.claim(tokenHash);
    this.finish(tokenHash);
    return grant;
  }

  /** Invalidates the unused credentials of a session. */
  revokeSession(roomSessionId: RoomSessionId): void {
    for (const [key, entry] of this.byHash) {
      if (entry.roomSessionId === roomSessionId) this.byHash.delete(key);
    }
  }

  private sweep(now: number): void {
    for (const [key, entry] of this.byHash) {
      if (entry.expiresAt <= now) this.byHash.delete(key);
    }
  }
}

export type AdminRealtimeCredentialIssued =
  | { ok: true; credential: string; expiresAt: Date; roomSessionId: RoomSessionId }
  | { ok: false; code: 'ROOM_NOT_FOUND' | 'ROOM_NOT_OPEN' };

export function createAdminRealtimeCredentials(deps: {
  lookup: AdminRoomSessionLookup;
  store: AdminRealtimeCredentialStore;
}) {
  return {
    async issue(administratorId: UserId, roomId: RoomId): Promise<AdminRealtimeCredentialIssued> {
      const found = await deps.lookup.findRoomWithActiveSession(administratorId, roomId);
      if (!found) return { ok: false, code: 'ROOM_NOT_FOUND' };
      if (!found.activeSession) return { ok: false, code: 'ROOM_NOT_OPEN' };
      const roomSessionId = found.activeSession.id;
      const { token, expiresAt } = deps.store.issue({ administratorId, roomId, roomSessionId });
      return { ok: true, credential: token, expiresAt, roomSessionId };
    },
  };
}

export type AdminRealtimeCredentials = ReturnType<typeof createAdminRealtimeCredentials>;
