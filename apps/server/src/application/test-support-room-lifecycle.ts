import {
  countsTowardsRoomLimit,
  type UserId,
  type ParticipantId,
  type ParticipantStatus,
  type RoomId,
  type RoomSessionId,
  type RoomSessionStatus,
} from '@vuoo/domain';
import type { RoomContext } from '@vuoo/multiplayer-core';

import type {
  DisplayCredentialLookup,
  DisplayCredentialRecord,
} from '../realtime/display-credentials.js';
import type { AdminRoomSession, AdminRoomSessionLookup } from './admin-realtime-credential.js';
import type {
  ExpiredSessionCandidate,
  RoomLifecycleStore,
  RoomLifecycleUnit,
} from './room-lifecycle.js';
import type { InMemoryRoomRepository } from './test-support-rooms.js';

interface StoredSession {
  id: RoomSessionId;
  roomId: RoomId;
  sequenceNumber: number;
  status: RoomSessionStatus;
  openedAt: Date | null;
  closedAt: Date | null;
}

interface StoredCredential {
  id: string;
  roomSessionId: RoomSessionId;
  createdAt: Date;
  revokedAt: Date | null;
}

export interface StoredParticipant {
  id: ParticipantId;
  roomSessionId: RoomSessionId;
  nickname: string;
  normalizedNickname: string;
  status: ParticipantStatus;
  joinedAt: Date;
  lastSeenAt?: Date | null;
}

export interface StoredParticipantSession {
  id: string;
  participantId: ParticipantId;
  roomSessionId: RoomSessionId;
  issuedAt: Date;
  revokedAt: Date | null;
  grantsHost: boolean;
}

const UNFINISHED: readonly RoomSessionStatus[] = ['CREATED', 'ACTIVE', 'CLOSING'];

/**
 * In-memory room lifecycle, with PostgreSQL semantics: per-room lock, rollback when
 * `work` throws, one non-closed session per room, unique sequence and token_hash.
 */
export class InMemoryRoomLifecycleStore
  implements RoomLifecycleStore, DisplayCredentialLookup, AdminRoomSessionLookup
{
  readonly sessions = new Map<string, StoredSession>();
  /** Por token_hash. */
  readonly displayCredentials = new Map<string, StoredCredential>();
  readonly participants = new Map<string, StoredParticipant>();
  /** Por token_hash. */
  readonly participantSessions = new Map<string, StoredParticipantSession>();
  readonly roomRepository: InMemoryRoomRepository;
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(roomRepository: InMemoryRoomRepository) {
    this.roomRepository = roomRepository;
  }

  findExpiredSessionCandidates(openedAtOrBefore: Date): Promise<ExpiredSessionCandidate[]> {
    const candidates: ExpiredSessionCandidate[] = [];
    for (const session of this.sessions.values()) {
      const room = this.roomRepository.rooms.get(session.roomId);
      if (
        room?.status === 'OPEN' &&
        session.status === 'ACTIVE' &&
        session.openedAt !== null &&
        session.openedAt.getTime() <= openedAtOrBefore.getTime()
      ) {
        candidates.push({ roomId: room.id, administratorId: room.createdBy });
      }
    }
    return Promise.resolve(candidates);
  }

  inRoomTransaction<T>(
    administratorId: UserId,
    roomId: RoomId,
    work: (unit: RoomLifecycleUnit) => Promise<T>,
  ): Promise<T | undefined> {
    return this.withRoomLock(roomId, () => this.runLocked(administratorId, roomId, work));
  }

  /** Equivalent to FOR UPDATE on the room: operations on the same room run serially. */
  withRoomLock<T>(roomId: RoomId, fn: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(roomId) ?? Promise.resolve();
    const next = previous.then(fn);
    this.locks.set(
      roomId,
      next.catch(() => undefined),
    );
    return next;
  }

  /** Copy of the state to undo a transaction that failed. */
  snapshot(): () => void {
    const sessions = new Map([...this.sessions].map(([k, v]) => [k, { ...v }]));
    const credentials = new Map([...this.displayCredentials].map(([k, v]) => [k, { ...v }]));
    const participants = new Map([...this.participants].map(([k, v]) => [k, { ...v }]));
    const participantSessions = new Map(
      [...this.participantSessions].map(([k, v]) => [k, { ...v }]),
    );
    const restore = <K, V>(target: Map<K, V>, source: Map<K, V>) => {
      target.clear();
      for (const [k, v] of source) target.set(k, v);
    };
    return () => {
      restore(this.sessions, sessions);
      restore(this.displayCredentials, credentials);
      restore(this.participants, participants);
      restore(this.participantSessions, participantSessions);
    };
  }

  private async runLocked<T>(
    administratorId: UserId,
    roomId: RoomId,
    work: (unit: RoomLifecycleUnit) => Promise<T>,
  ): Promise<T | undefined> {
    const room = this.roomRepository.rooms.get(roomId);
    if (!room || room.createdBy !== administratorId) return undefined;

    const backup = { room: { ...room }, restore: this.snapshot() };
    const sessionsOfRoom = () => [...this.sessions.values()].filter((s) => s.roomId === roomId);

    const unit: RoomLifecycleUnit = {
      room: { ...room },
      unfinishedSession: () => {
        const session = sessionsOfRoom().find((s) => UNFINISHED.includes(s.status));
        return Promise.resolve(
          session && {
            id: session.id,
            sequenceNumber: session.sequenceNumber,
            status: session.status,
            openedAt: session.openedAt,
          },
        );
      },
      nextSequenceNumber: () =>
        Promise.resolve(Math.max(0, ...sessionsOfRoom().map((s) => s.sequenceNumber)) + 1),
      updateRoomStatus: (status, at) => {
        room.status = status;
        room.updatedAt = at;
        return Promise.resolve();
      },
      insertActiveSession: (session) => {
        const existing = sessionsOfRoom();
        if (existing.some((s) => UNFINISHED.includes(s.status))) {
          throw new Error('room_sessions_one_unfinished_per_room');
        }
        if (existing.some((s) => s.sequenceNumber === session.sequenceNumber)) {
          throw new Error('room_sessions_room_sequence_unique');
        }
        this.sessions.set(session.id, {
          ...session,
          roomId,
          status: 'ACTIVE',
          closedAt: null,
        });
        return Promise.resolve();
      },
      closeSession: (sessionId, closedAt) => {
        const session = this.sessions.get(sessionId);
        if (session?.roomId === roomId) {
          session.status = 'CLOSED';
          session.closedAt = closedAt;
        }
        return Promise.resolve();
      },
      insertDisplayCredential: ({ tokenHash, ...credential }) => {
        if (this.displayCredentials.has(tokenHash)) {
          throw new Error('display_credentials_token_hash_unique');
        }
        this.displayCredentials.set(tokenHash, { ...credential, revokedAt: null });
        return Promise.resolve();
      },
      revokeDisplayCredentials: (roomSessionId, revokedAt) => {
        for (const credential of this.displayCredentials.values()) {
          if (credential.roomSessionId === roomSessionId && credential.revokedAt === null) {
            credential.revokedAt = revokedAt;
          }
        }
        return Promise.resolve();
      },
      deleteParticipants: (roomSessionId) => {
        // Same effect as the cascading foreign key: the participants and their credentials go together.
        for (const [id, participant] of this.participants) {
          if (participant.roomSessionId === roomSessionId) this.participants.delete(id);
        }
        for (const [tokenHash, credential] of this.participantSessions) {
          if (credential.roomSessionId === roomSessionId)
            this.participantSessions.delete(tokenHash);
        }
        return Promise.resolve();
      },
      countOtherRoomsInLimit: () =>
        Promise.resolve(
          [...this.roomRepository.rooms.values()].filter(
            (other) =>
              other.createdBy === administratorId &&
              other.id !== roomId &&
              countsTowardsRoomLimit(other.status),
          ).length,
        ),
    };

    try {
      return await work(unit);
    } catch (error) {
      Object.assign(room, backup.room);
      backup.restore();
      throw error;
    }
  }

  findDisplayCredential(tokenHash: string): Promise<DisplayCredentialRecord | undefined> {
    const credential = this.displayCredentials.get(tokenHash);
    const room = credential && this.roomContextOf(credential.roomSessionId);
    const session = credential && this.sessions.get(credential.roomSessionId);
    return Promise.resolve(
      credential && session && room
        ? {
            roomSessionId: credential.roomSessionId,
            sessionStatus: session.status,
            revokedAt: credential.revokedAt,
            room,
          }
        : undefined,
    );
  }

  /** Equivalente ao JOIN de `room_sessions` com `rooms` feito pelas consultas de credencial. */
  roomContextOf(roomSessionId: RoomSessionId): RoomContext | undefined {
    const session = this.sessions.get(roomSessionId);
    const room = session && this.roomRepository.rooms.get(session.roomId);
    return session && room
      ? {
          roomId: room.id,
          name: room.name,
          status: room.status,
          publicCode: room.publicCode,
          locale: room.locale,
          maxParticipants: room.maxParticipants,
          sessionSequenceNumber: session.sequenceNumber,
        }
      : undefined;
  }

  findRoomWithActiveSession(
    administratorId: UserId,
    roomId: RoomId,
  ): Promise<AdminRoomSession | undefined> {
    const room = this.roomRepository.rooms.get(roomId);
    if (!room || room.createdBy !== administratorId) return Promise.resolve(undefined);
    const active = [...this.sessions.values()].find(
      (s) => s.roomId === roomId && s.status === 'ACTIVE',
    );
    return Promise.resolve({
      room: { ...room },
      activeSession: active && { id: active.id, sequenceNumber: active.sequenceNumber },
    });
  }

  /** Room sessions in sequence order, for assertions. */
  sessionsOf(roomId: RoomId): StoredSession[] {
    return [...this.sessions.values()]
      .filter((s) => s.roomId === roomId)
      .sort((a, b) => a.sequenceNumber - b.sequenceNumber);
  }
}
