import {
  PARTICIPANT_RESUME_WINDOW_MS,
  participantResumeExpired,
  type ParticipantId,
  type ParticipantStatus,
  type RoomSessionId,
  type RoomSessionStatus,
} from '@vuoo/domain';
import type { RoomContext } from '@vuoo/multiplayer-core';

import {
  UNAUTHENTICATED,
  withPlainCredential,
  type CredentialResolver,
  type CredentialResult,
  type HashedCredentialResolver,
} from './credentials.js';

export interface ParticipantCredentialRecord {
  roomSessionId: RoomSessionId;
  participantId: ParticipantId;
  nickname: string;
  participantStatus: ParticipantStatus;
  /** Last recorded presence change; basis of the expiry after a restart. */
  lastSeenAt: Date | null;
  sessionStatus: RoomSessionStatus;
  revokedAt: Date | null;
  /** Issued at join to the room owner: the connection also carries host rights (ADR-0008). */
  grantsHost: boolean;
  room: RoomContext;
}

export interface ParticipantCredentialLookup {
  findParticipantCredential(tokenHash: string): Promise<ParticipantCredentialRecord | undefined>;
}

/**
 * Participant credential issued on joining (ADR-0004; docs/realtime-protocol.md §6.1). Participant,
 * nickname and session come from the credential record, never from the client. A participant who left or expired
 * no longer exists (ADR-0012), so its credential is unknown (`UNAUTHENTICATED`); a revoked credential or
 * DISCONNECTED beyond the tolerance window receive `SESSION_EXPIRED`.
 */
export function createParticipantCredentialResolver(
  lookup: ParticipantCredentialLookup,
  options: { resumeWindowMs?: number; now?: () => Date } = {},
): HashedCredentialResolver & CredentialResolver {
  const resumeWindowMs = options.resumeWindowMs ?? PARTICIPANT_RESUME_WINDOW_MS;
  const now = options.now ?? (() => new Date());
  return withPlainCredential({
    async resolveHash(tokenHash: string): Promise<CredentialResult> {
      const found = await lookup.findParticipantCredential(tokenHash);
      if (!found) return UNAUTHENTICATED;
      if (
        found.revokedAt !== null ||
        // The LiveRoom deletes the participant at the end of the window; without it (server restarted), the deadline applies.
        participantResumeExpired(found.participantStatus, found.lastSeenAt, now(), resumeWindowMs)
      ) {
        return { ok: false, code: 'SESSION_EXPIRED' };
      }
      if (found.sessionStatus !== 'ACTIVE') return { ok: false, code: 'ROOM_NOT_OPEN' };
      return {
        ok: true,
        identity: {
          clientType: 'CONTROLLER',
          roomSessionId: found.roomSessionId,
          room: found.room,
          participant: {
            participantId: found.participantId,
            nickname: found.nickname,
            // Already connected earlier in this session: a recreated LiveRoom treats it as a return.
            returning: found.participantStatus !== 'JOINING',
            isHost: found.grantsHost,
          },
        },
      };
    },
  });
}
