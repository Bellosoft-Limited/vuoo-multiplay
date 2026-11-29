import { type ParticipantId, type RoomSessionId } from '@vuoo/domain';

import type {
  ParticipantCredentialLookup,
  ParticipantCredentialRecord,
} from '../realtime/participant-credentials.js';
import type {
  ParticipantPresenceStore,
  PresenceRemoval,
  PresenceTransition,
} from '../realtime/presence-recorder.js';
import type { ParticipantJoinStore, ParticipantJoinUnit } from './participant-join.js';
import type { RoomRecord } from './rooms.js';
import type { InMemoryRoomLifecycleStore } from './test-support-room-lifecycle.js';

/**
 * In-memory participants over the same room lifecycle state, with the semantics of the
 * PostgreSQL: per-room lock shared with close/restart, rollback, normalized nickname
 * unique per session, unique token_hash and one live credential per participant.
 */
export class InMemoryParticipantStore
  implements ParticipantJoinStore, ParticipantCredentialLookup, ParticipantPresenceStore
{
  private readonly lifecycle: InMemoryRoomLifecycleStore;

  constructor(lifecycle: InMemoryRoomLifecycleStore) {
    this.lifecycle = lifecycle;
  }

  inRoomTransactionByCode<T>(
    publicCode: string,
    work: (unit: ParticipantJoinUnit) => Promise<T>,
  ): Promise<T | undefined> {
    const found = this.findRoomByCode(publicCode);
    if (!found) return Promise.resolve(undefined);
    return this.lifecycle.withRoomLock(found.id, async () => {
      // Re-read after the lock, like FOR UPDATE: the room may have changed while waiting.
      const room = this.findRoomByCode(publicCode);
      if (!room) return undefined;
      const restore = this.lifecycle.snapshot();
      const participantsOf = (roomSessionId: RoomSessionId) =>
        [...this.lifecycle.participants.values()].filter((p) => p.roomSessionId === roomSessionId);

      const unit: ParticipantJoinUnit = {
        room: {
          status: room.status,
          locale: room.locale,
          maxParticipants: room.maxParticipants,
          experienceKey: room.experienceKey,
          createdBy: room.createdBy,
        },
        activeSessionId: () =>
          Promise.resolve(
            this.lifecycle.sessionsOf(room.id).find((s) => s.status === 'ACTIVE')?.id,
          ),
        deleteExpiredParticipants: (roomSessionId, resumeCutoff) => {
          for (const p of participantsOf(roomSessionId)) {
            if (
              p.status === 'DISCONNECTED' &&
              p.lastSeenAt != null &&
              p.lastSeenAt.getTime() <= resumeCutoff.getTime()
            ) {
              this.removeParticipant(p.id);
            }
          }
          return Promise.resolve();
        },
        takenNicknameKeys: (roomSessionId) =>
          Promise.resolve(new Set(participantsOf(roomSessionId).map((p) => p.normalizedNickname))),
        occupiedSeats: (roomSessionId, resumeCutoff) =>
          Promise.resolve(
            participantsOf(roomSessionId).filter(
              (p) =>
                !(
                  p.status === 'DISCONNECTED' &&
                  p.lastSeenAt != null &&
                  p.lastSeenAt.getTime() <= resumeCutoff.getTime()
                ),
            ).length,
          ),
        insertParticipant: (participant) => {
          if (
            participantsOf(participant.roomSessionId).some(
              (p) => p.normalizedNickname === participant.normalizedNickname,
            )
          ) {
            throw new Error('participants_room_session_nickname_unique');
          }
          this.lifecycle.participants.set(participant.id, {
            ...participant,
            status: 'JOINING',
          });
          return Promise.resolve();
        },
        insertParticipantSession: ({ tokenHash, ...credential }) => {
          const participant = this.lifecycle.participants.get(credential.participantId);
          if (participant?.roomSessionId !== credential.roomSessionId) {
            throw new Error('participant_sessions_participant_fk');
          }
          if (this.lifecycle.participantSessions.has(tokenHash)) {
            throw new Error('participant_sessions_token_hash_unique');
          }
          const live = [...this.lifecycle.participantSessions.values()].some(
            (s) => s.participantId === credential.participantId && s.revokedAt === null,
          );
          if (live) throw new Error('participant_sessions_one_live_per_participant');
          this.lifecycle.participantSessions.set(tokenHash, { ...credential, revokedAt: null });
          return Promise.resolve();
        },
      };

      try {
        return await work(unit);
      } catch (error) {
        restore();
        throw error;
      }
    });
  }

  findParticipantCredential(tokenHash: string): Promise<ParticipantCredentialRecord | undefined> {
    const credential = this.lifecycle.participantSessions.get(tokenHash);
    const participant = credential && this.lifecycle.participants.get(credential.participantId);
    const session = credential && this.lifecycle.sessions.get(credential.roomSessionId);
    const room = credential && this.lifecycle.roomContextOf(credential.roomSessionId);
    return Promise.resolve(
      credential && participant && session && room
        ? {
            room,
            roomSessionId: credential.roomSessionId,
            participantId: credential.participantId,
            nickname: participant.nickname,
            participantStatus: participant.status,
            lastSeenAt: participant.lastSeenAt ?? null,
            sessionStatus: session.status,
            revokedAt: credential.revokedAt,
            grantsHost: credential.grantsHost,
          }
        : undefined,
    );
  }

  /** Same effect as the cascading foreign key: the participant and its credentials go together. */
  private removeParticipant(participantId: ParticipantId): boolean {
    for (const [tokenHash, credential] of this.lifecycle.participantSessions) {
      if (credential.participantId === participantId)
        this.lifecycle.participantSessions.delete(tokenHash);
    }
    return this.lifecycle.participants.delete(participantId);
  }

  /** Same semantics as `createParticipantPresenceStore.remove`. */
  remove({ roomSessionId, participantId }: PresenceRemoval): Promise<boolean> {
    const participant = this.lifecycle.participants.get(participantId);
    if (participant?.roomSessionId !== roomSessionId) return Promise.resolve(false);
    return Promise.resolve(this.removeParticipant(participantId));
  }

  /** Same semantics as `createParticipantPresenceStore.transition`: conditional on the origin state. */
  transition({ roomSessionId, participantId, from, to, at }: PresenceTransition): Promise<boolean> {
    const participant = this.lifecycle.participants.get(participantId);
    if (participant?.roomSessionId !== roomSessionId || !from.includes(participant.status)) {
      return Promise.resolve(false);
    }
    participant.status = to;
    participant.lastSeenAt = at;
    return Promise.resolve(true);
  }

  /** Session participants, for assertions. */
  participantsOf(roomSessionId: RoomSessionId) {
    return [...this.lifecycle.participants.values()].filter(
      (p) => p.roomSessionId === roomSessionId,
    );
  }

  private findRoomByCode(publicCode: string): RoomRecord | undefined {
    return [...this.lifecycle.roomRepository.rooms.values()].find(
      (room) => room.publicCode === publicCode && room.status !== 'ARCHIVED',
    );
  }
}
