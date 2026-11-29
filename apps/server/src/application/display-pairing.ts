import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import type { ExperienceManifest } from '@vuoo/contracts';
import type { RoomId, RoomSessionId, UserId } from '@vuoo/domain';

import type { AdminRoomSessionLookup } from './admin-realtime-credential.js';
import type { DisplayCredentialIssued } from './room-lifecycle.js';

// Display pairing (ADR-0008): the room owner asks for a short code, the person at the big
// screen types it, and the server exchanges it for the Display credential of ADR-0004. The code is the only secret the
// two people share, so it is short lived, single use and rate limited at the HTTP edge. Only a keyed hash of it is
// kept, in memory: one process in the MVP (ADR-0007), a server restart only means asking for a new code.

/** Lifetime of a code (ADR-0008). */
export const PAIRING_CODE_TTL_MS = 5 * 60 * 1000;
/** How long a used, replaced or expired code is remembered, to tell "expired" from "never existed". */
const TOMBSTONE_MS = 10 * 60 * 1000;
/** Entries (live and remembered) one user may hold, so one account cannot crowd the store out for the others. */
const MAX_ENTRIES_PER_USER = 20;

export interface PairingGrant {
  administratorId: UserId;
  roomId: RoomId;
  roomSessionId: RoomSessionId;
}

type EntryState = 'live' | 'claimed' | 'dead';

interface Entry extends PairingGrant {
  /** HMAC of the code (32 bytes). */
  digest: Buffer;
  expiresAt: number;
  state: EntryState;
}

export type PairingClaim =
  | { status: 'ok'; grant: PairingGrant }
  /** Never issued, or forgotten. */
  | { status: 'unknown' }
  /** Issued, but expired, already used, being used by another request, replaced or its session ended. */
  | { status: 'expired' };

/**
 * Pairing codes held in memory, by keyed hash, with a TTL and single use. The key is random per process, so a
 * memory dump holds no hash that can be searched offline; a code is never logged or stored in plain text.
 */
export class PairingCodeStore {
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly maxEntries: number;
  private readonly key = randomBytes(32);
  private readonly entries = new Set<Entry>();

  constructor(options: { ttlMs?: number; now?: () => number; maxEntries?: number } = {}) {
    this.ttlMs = options.ttlMs ?? PAIRING_CODE_TTL_MS;
    this.now = options.now ?? Date.now;
    this.maxEntries = options.maxEntries ?? 1_000;
  }

  get size(): number {
    return this.entries.size;
  }

  /** True while a live (usable) code with this text exists: the issuer asks it to keep codes unique. */
  isLive(code: string): boolean {
    const now = this.now();
    const digest = this.digest(code);
    let live = false;
    for (const entry of this.entries) {
      if (this.isUsable(entry, now) && timingSafeEqual(entry.digest, digest)) live = true;
    }
    return live;
  }

  /**
   * Registers `code` for the grant. A room session has one usable code at a time: the previous ones become
   * "expired" at once, so the host who asks again invalidates the code that was on the screen.
   * Room is made only from dead entries (used, replaced, expired): a live code is never dropped to fit another, so
   * one user cannot take the codes of the others. `undefined` means the store is full of live codes.
   */
  issue(code: string, grant: PairingGrant): { expiresAt: Date } | undefined {
    const now = this.now();
    this.sweep(now);
    for (const entry of this.entries) {
      if (entry.roomSessionId === grant.roomSessionId && entry.state === 'live') {
        entry.state = 'dead';
      }
    }
    // Per-user limit, then the global one: both forget only remembered (dead) entries, oldest first.
    let own = 0;
    for (const entry of this.entries) if (entry.administratorId === grant.administratorId) own++;
    if (own >= MAX_ENTRIES_PER_USER) {
      const excess = own - MAX_ENTRIES_PER_USER + 1;
      const mine = (entry: Entry) => entry.administratorId === grant.administratorId;
      if (this.forget(mine, excess) < excess) return undefined;
    }
    const missing = this.entries.size - this.maxEntries + 1;
    if (missing > 0 && this.forget(() => true, missing) < missing) return undefined;
    const expiresAt = now + this.ttlMs;
    this.entries.add({ ...grant, digest: this.digest(code), expiresAt, state: 'live' });
    return { expiresAt: new Date(expiresAt) };
  }

  /**
   * Reserves the grant for the redemption in progress: a second request with the same code does not get it
   * (single use), and `release` gives it back if the exchange fails without an answer. Every entry is compared,
   * in constant time and without stopping at the first match, so the answer time does not depend on the code.
   */
  claim(code: string): PairingClaim {
    const now = this.now();
    this.sweep(now);
    const digest = this.digest(code);
    let found: Entry | undefined;
    for (const entry of this.entries) {
      if (timingSafeEqual(entry.digest, digest)) found = entry;
    }
    if (!found) return { status: 'unknown' };
    if (!this.isUsable(found, now)) return { status: 'expired' };
    found.state = 'claimed';
    return {
      status: 'ok',
      grant: {
        administratorId: found.administratorId,
        roomId: found.roomId,
        roomSessionId: found.roomSessionId,
      },
    };
  }

  /** The exchange ended with an answer: the code is spent. */
  finish(code: string): void {
    this.settle(code, 'dead');
  }

  /** The exchange failed without an answer (e.g. database down): the code comes back, unless it expired. */
  release(code: string): void {
    this.settle(code, 'live');
  }

  /** The room session ended: its codes cannot be redeemed any more. */
  revokeSession(roomSessionId: RoomSessionId): void {
    for (const entry of this.entries) {
      if (entry.roomSessionId === roomSessionId) entry.state = 'dead';
    }
  }

  private settle(code: string, state: EntryState): void {
    const digest = this.digest(code);
    for (const entry of this.entries) {
      if (entry.state === 'claimed' && timingSafeEqual(entry.digest, digest)) entry.state = state;
    }
  }

  private isUsable(entry: Entry, now: number): boolean {
    return entry.state === 'live' && entry.expiresAt > now;
  }

  private digest(code: string): Buffer {
    return createHmac('sha256', this.key).update(code).digest();
  }

  /** Deletes up to `count` remembered (dead) entries that match, oldest first; returns how many were deleted. */
  private forget(matches: (entry: Entry) => boolean, count: number): number {
    let deleted = 0;
    for (const entry of this.entries) {
      if (deleted >= count) break;
      if (entry.state === 'dead' && matches(entry)) {
        this.entries.delete(entry);
        deleted++;
      }
    }
    return deleted;
  }

  private sweep(now: number): void {
    for (const entry of this.entries) {
      if (entry.state !== 'claimed' && entry.expiresAt + TOMBSTONE_MS <= now) {
        this.entries.delete(entry);
      }
    }
  }
}

export type PairingCodeIssued =
  | { ok: true; code: string; expiresAt: Date; roomSessionId: RoomSessionId }
  | {
      ok: false;
      code: 'ROOM_NOT_FOUND' | 'ROOM_NOT_OPEN' | 'DISPLAY_NOT_USED' | 'PAIRING_BUSY';
    };

export type PairingRedemption =
  | { ok: true; credential: string; roomSessionId: RoomSessionId }
  | { ok: false; code: 'PAIRING_CODE_INVALID' | 'PAIRING_CODE_EXPIRED' };

export interface DisplayPairingDependencies {
  /** The owner's room and its ACTIVE session (`created_by` filter, ADR-0003). */
  lookup: AdminRoomSessionLookup;
  store: PairingCodeStore;
  /** Manifest of a registered experience: `presentation.display` decides whether a screen is paired (ADR-0008). */
  manifestOf: (key: string) => Pick<ExperienceManifest, 'presentation'> | undefined;
  /** The lifecycle operation that stores the Display credential, with the room locked. */
  issueDisplayCredential: (
    administratorId: UserId,
    roomId: RoomId,
    roomSessionId: RoomSessionId,
  ) => Promise<DisplayCredentialIssued>;
  /** A Display was paired: the session's earlier Display connections must be closed (ADR-0008, a screen is replaced). */
  onDisplayReplaced?: (roomSessionId: RoomSessionId) => void;
  /** Random code of the public alphabet (ADR-0006). */
  generateCode: () => string;
}

export function createDisplayPairing(deps: DisplayPairingDependencies) {
  return {
    /** The owner asks for the code of the room's current session. Needs an open room whose game uses a screen. */
    async issue(administratorId: UserId, roomId: RoomId): Promise<PairingCodeIssued> {
      const found = await deps.lookup.findRoomWithActiveSession(administratorId, roomId);
      if (!found) return { ok: false, code: 'ROOM_NOT_FOUND' };
      if (deps.manifestOf(found.room.experienceKey)?.presentation.display === 'none') {
        return { ok: false, code: 'DISPLAY_NOT_USED' };
      }
      if (found.room.status !== 'OPEN' || !found.activeSession) {
        return { ok: false, code: 'ROOM_NOT_OPEN' };
      }
      const roomSessionId = found.activeSession.id;
      let code = deps.generateCode();
      // Two live codes never collide, or the exchange could not tell which room is meant.
      for (let attempt = 0; attempt < 10 && deps.store.isLive(code); attempt++) {
        code = deps.generateCode();
      }
      const issued = deps.store.issue(code, { administratorId, roomId, roomSessionId });
      if (!issued) return { ok: false, code: 'PAIRING_BUSY' };
      return { ok: true, code, expiresAt: issued.expiresAt, roomSessionId };
    },

    /**
     * The big screen exchanges the code for its credential. Never throws for a bad code; a failure of the
     * database gives the code back and propagates (the route answers 500, the person types it again).
     */
    async redeem(code: string): Promise<PairingRedemption> {
      const claim = deps.store.claim(code);
      if (claim.status === 'unknown') return { ok: false, code: 'PAIRING_CODE_INVALID' };
      if (claim.status === 'expired') return { ok: false, code: 'PAIRING_CODE_EXPIRED' };
      const { administratorId, roomId, roomSessionId } = claim.grant;
      let issued: DisplayCredentialIssued;
      try {
        issued = await deps.issueDisplayCredential(administratorId, roomId, roomSessionId);
      } catch (error) {
        deps.store.release(code);
        throw error;
      }
      deps.store.finish(code);
      // The session ended or the room was removed between the code and the exchange.
      if (!issued.ok) return { ok: false, code: 'PAIRING_CODE_EXPIRED' };
      // The credentials before this one are revoked, but a screen already connected would keep receiving the room.
      deps.onDisplayReplaced?.(roomSessionId);
      return { ok: true, credential: issued.displayCredential, roomSessionId };
    },
  };
}

export type DisplayPairing = ReturnType<typeof createDisplayPairing>;
