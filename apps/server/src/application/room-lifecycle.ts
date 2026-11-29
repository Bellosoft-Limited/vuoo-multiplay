import {
  MAX_OPEN_ROOMS_PER_USER,
  ROOM_SESSION_MAX_AGE_MS,
  countsTowardsRoomLimit,
  isRoomSessionExpired,
  roomActionEndsSession,
  roomSessionExpiryCutoff,
  roomActionStartsSession,
  transitionRoom,
  transitionRoomSession,
  type UserId,
  type RoomAction,
  type RoomId,
  type RoomSessionId,
  type RoomSessionStatus,
  type RoomStatus,
} from '@vuoo/domain';

import { generateToken, hashToken } from '../security/tokens.js';
import type { RoomRecord } from './rooms.js';

// Open, close, restart and archive a room and the Display credential. The Display
// credential is issued only when a pairing code is redeemed (ADR-0008), never when a session opens.
// Closing or restarting also revokes the session's Display and participant credentials.
// A session open for 24 h is closed automatically, like a close (ADR-0006).

export interface RoomSessionRecord {
  id: RoomSessionId;
  sequenceNumber: number;
  status: RoomSessionStatus;
  openedAt: Date | null;
}

/** Operations available inside the transaction, with the administrator's room locked. */
export interface RoomLifecycleUnit {
  readonly room: RoomRecord;
  /** The room's only non-closed session, if any (docs/domain-model.md §11). */
  unfinishedSession(): Promise<RoomSessionRecord | undefined>;
  nextSequenceNumber(): Promise<number>;
  updateRoomStatus(status: RoomStatus, at: Date): Promise<void>;
  insertActiveSession(session: {
    id: RoomSessionId;
    sequenceNumber: number;
    openedAt: Date;
  }): Promise<void>;
  closeSession(sessionId: RoomSessionId, closedAt: Date): Promise<void>;
  insertDisplayCredential(credential: {
    id: string;
    roomSessionId: RoomSessionId;
    tokenHash: string;
    createdAt: Date;
  }): Promise<void>;
  revokeDisplayCredentials(roomSessionId: RoomSessionId, revokedAt: Date): Promise<void>;
  /** Deletes the session's participants and, with them, their credentials (ADR-0004, ADR-0012). */
  deleteParticipants(roomSessionId: RoomSessionId): Promise<void>;
  /**
   * The owner's other rooms that count against the limit (drafts and open, ADR-0006). Locks the owner as a creation
   * does, so a reopen and a creation cannot both pass the limit.
   */
  countOtherRoomsInLimit(): Promise<number>;
}

/** Room with an expired session, candidate for expiry; the owner is used to lock the room (ADR-0003). */
export interface ExpiredSessionCandidate {
  roomId: RoomId;
  administratorId: UserId;
}

export interface RoomLifecycleStore {
  /**
   * OPEN rooms whose ACTIVE session opened at `openedAtOrBefore` or earlier (ADR-0006). The only read without
   * an owner filter: it belongs to the expiry process, never to a route. Each candidate is re-checked
   * inside `inRoomTransaction`, with the room locked.
   */
  findExpiredSessionCandidates(openedAtOrBefore: Date): Promise<ExpiredSessionCandidate[]>;
  /**
   * Runs `work` in a transaction with the room locked (concurrency serialized per room).
   * A non-existent room or one of another administrator returns `undefined` without running `work` (ADR-0003).
   * An exception in `work` rolls back everything.
   */
  inRoomTransaction<T>(
    administratorId: UserId,
    roomId: RoomId,
    work: (unit: RoomLifecycleUnit) => Promise<T>,
  ): Promise<T | undefined>;
}

export interface SessionStarted {
  session: RoomSessionRecord;
}

export type RoomLifecycleError =
  | { ok: false; code: 'ROOM_NOT_FOUND' }
  | { ok: false; code: 'INVALID_STATE_TRANSITION' }
  | { ok: false; code: 'OPEN_ROOM_LIMIT_REACHED' };

export type RoomChanged = { ok: true; room: RoomRecord } | RoomLifecycleError;
export type RoomSessionChanged =
  ({ ok: true; room: RoomRecord } & SessionStarted) | RoomLifecycleError;
export type DisplayCredentialIssued =
  | {
      ok: true;
      session: RoomSessionRecord;
      /** Plain token, delivered once in the response; the database keeps only the hash. */
      displayCredential: string;
    }
  | { ok: false; code: 'ROOM_NOT_FOUND' | 'ROOM_NOT_OPEN' };

/** Reason sent in `room.closed` to the connections of the closed session. */
export type SessionEndReason = 'closed' | 'restarted' | 'expired';

export interface RoomLifecycleDependencies {
  store: RoomLifecycleStore;
  generateId: () => string;
  now: () => Date;
  /**
   * After commit, for each closed session: revokes what lives in memory and drops the
   * session's realtime connections with the reason.
   */
  onSessionEnded?: (roomSessionId: RoomSessionId, reason: SessionEndReason) => void;
  /** After commit, when a session starts (open, restart): the composition starts the experience (ADR-0008). */
  onSessionStarted?: (administratorId: UserId, roomId: RoomId) => void;
  /** Maximum age of an open session; default 24 h (ADR-0006). */
  sessionMaxAgeMs?: number;
  /** Rooms a user may have open (ADR-0006); reopening a closed room respects it too. Default MAX_OPEN_ROOMS_PER_USER. */
  maxOpenRooms?: number;
}

export function createRoomLifecycle(deps: RoomLifecycleDependencies) {
  async function startSession(unit: RoomLifecycleUnit, at: Date): Promise<SessionStarted> {
    const session: RoomSessionRecord = {
      id: deps.generateId() as RoomSessionId,
      sequenceNumber: await unit.nextSequenceNumber(),
      status: 'ACTIVE',
      openedAt: at,
    };
    await unit.insertActiveSession({
      id: session.id,
      sequenceNumber: session.sequenceNumber,
      openedAt: at,
    });
    return { session };
  }

  /** Closes the current session, revokes the Display credentials and deletes the participants (docs/domain-model.md §5, ADR-0012). */
  async function endSession(unit: RoomLifecycleUnit, at: Date): Promise<RoomSessionId | undefined> {
    const session = await unit.unfinishedSession();
    if (!session) return undefined;
    const closing = transitionRoomSession(session.status, 'beginClosing');
    const closed = closing.ok && transitionRoomSession(closing.to, 'finishClosing');
    if (!closed || !closed.ok) {
      throw new Error(`Session ${session.id} in unexpected state: ${session.status}`);
    }
    await unit.revokeDisplayCredentials(session.id, at);
    await unit.deleteParticipants(session.id);
    await unit.closeSession(session.id, at);
    return session.id;
  }

  async function apply(
    administratorId: UserId,
    roomId: RoomId,
    action: RoomAction,
  ): Promise<{ ok: true; room: RoomRecord; started?: SessionStarted } | RoomLifecycleError> {
    const result = await deps.store.inRoomTransaction(administratorId, roomId, async (unit) => {
      // Read after the room lock: with waiting in FOR UPDATE, the timestamps follow the real order.
      const at = deps.now();
      const transition = transitionRoom(unit.room.status, action);
      if (!transition.ok) return transition;
      // Reopening a closed room takes a place in the limit again (ADR-0006); a draft already holds one.
      if (action === 'open' && !countsTowardsRoomLimit(unit.room.status)) {
        const others = await unit.countOtherRoomsInLimit();
        if (others >= (deps.maxOpenRooms ?? MAX_OPEN_ROOMS_PER_USER)) {
          return { ok: false as const, code: 'OPEN_ROOM_LIMIT_REACHED' as const };
        }
      }
      const ended = roomActionEndsSession(action) ? await endSession(unit, at) : undefined;
      const started = roomActionStartsSession(action) ? await startSession(unit, at) : undefined;
      await unit.updateRoomStatus(transition.to, at);
      const room: RoomRecord = { ...unit.room, status: transition.to, updatedAt: at };
      return { ok: true as const, room, ended, ...(started ? { started } : {}) };
    });
    if (result?.ok && result.ended) {
      deps.onSessionEnded?.(result.ended, action === 'restart' ? 'restarted' : 'closed');
    }
    if (result?.ok && result.started) deps.onSessionStarted?.(administratorId, roomId);
    return result ?? { ok: false, code: 'ROOM_NOT_FOUND' };
  }

  async function withSession(
    administratorId: UserId,
    roomId: RoomId,
    action: 'open' | 'restart',
  ): Promise<RoomSessionChanged> {
    const result = await apply(administratorId, roomId, action);
    if (!result.ok) return result;
    if (!result.started) throw new Error(`Action ${action} did not start a session`);
    return { ok: true, room: result.room, ...result.started };
  }

  async function withoutSession(
    administratorId: UserId,
    roomId: RoomId,
    action: 'close' | 'archive',
  ): Promise<RoomChanged> {
    const result = await apply(administratorId, roomId, action);
    return result.ok ? { ok: true, room: result.room } : result;
  }

  const sessionMaxAgeMs = deps.sessionMaxAgeMs ?? ROOM_SESSION_MAX_AGE_MS;

  /** Closes the room's session if it is still expired, with the room locked. */
  async function expireRoom(
    candidate: ExpiredSessionCandidate,
  ): Promise<RoomSessionId | undefined> {
    const ended = await deps.store.inRoomTransaction(
      candidate.administratorId,
      candidate.roomId,
      async (unit) => {
        const at = deps.now();
        // Between the lookup and the lock, the room may have been closed or restarted: a new session does not expire.
        const transition = transitionRoom(unit.room.status, 'close');
        if (!transition.ok) return undefined;
        const session = await unit.unfinishedSession();
        if (!session || !isRoomSessionExpired(session.openedAt, at, sessionMaxAgeMs)) {
          return undefined;
        }
        const sessionId = await endSession(unit, at);
        await unit.updateRoomStatus(transition.to, at);
        return sessionId;
      },
    );
    if (ended) deps.onSessionEnded?.(ended, 'expired');
    return ended;
  }

  return {
    /**
     * Closes the sessions open for 24 h or more (ADR-0006): the room goes to CLOSED, the credentials
     * are revoked and the connections receive `room.closed` with reason `expired`. A room that fails
     * does not prevent the others; returns the closed sessions and the failures.
     */
    async expireSessions(): Promise<{ expired: RoomSessionId[]; failures: unknown[] }> {
      const cutoff = roomSessionExpiryCutoff(deps.now(), sessionMaxAgeMs);
      const candidates = await deps.store.findExpiredSessionCandidates(cutoff);
      const expired: RoomSessionId[] = [];
      const failures: unknown[] = [];
      for (const candidate of candidates) {
        try {
          const ended = await expireRoom(candidate);
          if (ended) expired.push(ended);
        } catch (error) {
          failures.push(error);
        }
      }
      return { expired, failures };
    },

    /** DRAFT or CLOSED → OPEN, with a new session. */
    open: (administratorId: UserId, roomId: RoomId) => withSession(administratorId, roomId, 'open'),

    /** OPEN → CLOSED; the session ends and its credentials are revoked. */
    close: (administratorId: UserId, roomId: RoomId) =>
      withoutSession(administratorId, roomId, 'close'),

    /** Room stays OPEN: the current session ends and another starts, in the same transaction. */
    restart: (administratorId: UserId, roomId: RoomId) =>
      withSession(administratorId, roomId, 'restart'),

    /** DRAFT or CLOSED → ARCHIVED; the public code can be reused (ADR-0006). */
    archive: (administratorId: UserId, roomId: RoomId) =>
      withoutSession(administratorId, roomId, 'archive'),

    /**
     * Display credential for `roomSessionId`, which must still be the room's active session (the pairing code was
     * issued for it); the session's previous Display credentials are revoked, as a screen is replaced (ADR-0008).
     * The room is read with the owner filter and locked, like every other operation (ADR-0003).
     */
    async issueDisplayCredential(
      administratorId: UserId,
      roomId: RoomId,
      roomSessionId: RoomSessionId,
    ): Promise<DisplayCredentialIssued> {
      const result = await deps.store.inRoomTransaction(administratorId, roomId, async (unit) => {
        const at = deps.now();
        const session = unit.room.status === 'OPEN' ? await unit.unfinishedSession() : undefined;
        if (session?.status !== 'ACTIVE' || session.id !== roomSessionId) {
          return { ok: false as const, code: 'ROOM_NOT_OPEN' as const };
        }
        await unit.revokeDisplayCredentials(session.id, at);
        const displayCredential = generateToken();
        await unit.insertDisplayCredential({
          id: deps.generateId(),
          roomSessionId: session.id,
          tokenHash: hashToken(displayCredential),
          createdAt: at,
        });
        return { ok: true as const, session, displayCredential };
      });
      return result ?? { ok: false, code: 'ROOM_NOT_FOUND' };
    },
  };
}

export type RoomLifecycle = ReturnType<typeof createRoomLifecycle>;
