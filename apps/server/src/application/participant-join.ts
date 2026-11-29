import { joinRefusal, seatLimit, type ExperienceManifest, type Locale } from '@vuoo/contracts';
import {
  nicknameKey,
  participantResumeCutoff,
  resolveNicknameConflict,
  validateNickname,
  type ParticipantId,
  type RoomSessionId,
  type RoomStatus,
  type UserId,
} from '@vuoo/domain';

import { generateToken, hashToken } from '../security/tokens.js';

// Participant join by public code (ADR-0006, ADR-0004), with the presentation rules of the room's
// experience (ADR-0008: late join and `players.max`) and host rights for the room owner (ADR-0008).

/** Room found by public code, already locked in the transaction. */
export interface JoinableRoom {
  status: RoomStatus;
  locale: Locale;
  maxParticipants: number;
  experienceKey: string;
  /** Owner of the room; read only to grant host rights to the owner's own join, never returned. */
  createdBy: UserId;
}

/** Operations inside the transaction, with the public-code room locked. */
export interface ParticipantJoinUnit {
  readonly room: JoinableRoom;
  /** The room's ACTIVE session, if any. */
  activeSessionId(): Promise<RoomSessionId | undefined>;
  /**
   * Deletes participants disconnected beyond the window whose expiry was never recorded (server restart), so a
   * stale nickname and its credential do not linger (ADR-0012).
   */
  deleteExpiredParticipants(roomSessionId: RoomSessionId, resumeCutoff: Date): Promise<void>;
  /** Keys (`normalized_nickname`) already used in the session; people who left were deleted and free theirs. */
  takenNicknameKeys(roomSessionId: RoomSessionId): Promise<Set<string>>;
  /**
   * Participants still holding a seat: not DISCONNECTED with a last presence before `resumeCutoff` (expired
   * window without a recorded expiry).
   */
  occupiedSeats(roomSessionId: RoomSessionId, resumeCutoff: Date): Promise<number>;
  insertParticipant(participant: {
    id: ParticipantId;
    roomSessionId: RoomSessionId;
    nickname: string;
    normalizedNickname: string;
    joinedAt: Date;
  }): Promise<void>;
  insertParticipantSession(credential: {
    id: string;
    participantId: ParticipantId;
    roomSessionId: RoomSessionId;
    tokenHash: string;
    issuedAt: Date;
    /** The credential also carries host rights: issued to the room owner (ADR-0008). */
    grantsHost: boolean;
  }): Promise<void>;
}

export interface ParticipantJoinStore {
  /**
   * Runs `work` in a transaction with the room locked, serializing joins with each other and with
   * close/restart. The code is looked up only among non-archived rooms, the scope in which it is
   * unique (ADR-0006). With no room, returns `undefined` without running `work`.
   */
  inRoomTransactionByCode<T>(
    publicCode: string,
    work: (unit: ParticipantJoinUnit) => Promise<T>,
  ): Promise<T | undefined>;
}

export type ParticipantJoinResult =
  | {
      ok: true;
      participantId: ParticipantId;
      roomSessionId: RoomSessionId;
      nickname: string;
      /** Room locale (ADR-0011), returned so the Controller renders in it before the first snapshot. */
      locale: Locale;
      /** Plain token, delivered once; the database keeps only the hash. */
      credential: string;
      /** The credential carries host rights (the room owner joined, ADR-0008). */
      isHost: boolean;
    }
  | {
      ok: false;
      code: 'INVALID_NICKNAME' | 'ROOM_NOT_FOUND' | 'ROOM_NOT_OPEN' | 'ROOM_FULL';
    };

export interface ParticipantJoinDependencies {
  store: ParticipantJoinStore;
  /** Manifest of a registered experience (`players.max`; ADR-0008). */
  manifestOf: (key: string) => ExperienceManifest | undefined;
  generateId: () => string;
  now: () => Date;
  /** Reconnection grace window (ADR-0002: 60 s). */
  resumeWindowMs?: number;
}

export function createParticipantJoin(deps: ParticipantJoinDependencies) {
  return {
    /**
     * Creates a new participant in the active session. Each join is a new identity, even on the
     * same device: the credential identifies the participant, not the nickname. `requester` is the signed-in user
     * resolved by the server from the session cookie, if any: when it is the room owner, the credential also carries
     * host rights (ADR-0008). The participant itself is never linked to the user (ADR-0005).
     */
    async join(
      publicCode: string,
      nicknameInput: string,
      requester?: { userId: UserId },
    ): Promise<ParticipantJoinResult> {
      // The contract already validates; repeating it here keeps the rule even if another adapter calls.
      const validated = validateNickname(nicknameInput);
      if (!validated.ok) return { ok: false, code: 'INVALID_NICKNAME' };

      const result = await deps.store.inRoomTransactionByCode(publicCode, async (unit) => {
        const at = deps.now();
        if (unit.room.status !== 'OPEN')
          return { ok: false as const, code: 'ROOM_NOT_OPEN' as const };
        const roomSessionId = await unit.activeSessionId();
        if (!roomSessionId) return { ok: false as const, code: 'ROOM_NOT_OPEN' as const };
        const resumeCutoff = participantResumeCutoff(at, deps.resumeWindowMs);
        await unit.deleteExpiredParticipants(roomSessionId, resumeCutoff);
        // The same rule as the public room list (`isJoinableNow`), so the list never promises a seat the join refuses.
        const manifest = deps.manifestOf(unit.room.experienceKey);
        const refusal = joinRefusal({
          participantCount: await unit.occupiedSeats(roomSessionId, resumeCutoff),
          seatLimit: manifest
            ? seatLimit(manifest, unit.room.maxParticipants)
            : unit.room.maxParticipants,
        });
        if (refusal) return { ok: false as const, code: refusal };

        const nickname = resolveNicknameConflict(
          validated.nickname,
          await unit.takenNicknameKeys(roomSessionId),
        );
        const participantId = deps.generateId() as ParticipantId;
        await unit.insertParticipant({
          id: participantId,
          roomSessionId,
          nickname,
          normalizedNickname: nicknameKey(nickname),
          joinedAt: at,
        });
        const credential = generateToken();
        const isHost = requester !== undefined && requester.userId === unit.room.createdBy;
        await unit.insertParticipantSession({
          id: deps.generateId(),
          participantId,
          roomSessionId,
          tokenHash: hashToken(credential),
          issuedAt: at,
          grantsHost: isHost,
        });
        return {
          ok: true as const,
          participantId,
          roomSessionId,
          nickname,
          locale: unit.room.locale,
          credential,
          isHost,
        };
      });
      return result ?? { ok: false, code: 'ROOM_NOT_FOUND' };
    },
  };
}

export type ParticipantJoin = ReturnType<typeof createParticipantJoin>;
