import type { Locale } from '@vuoo/contracts';
import {
  type ParticipantId,
  type ParticipantStatus,
  type RoomSessionId,
  type RoomSessionStatus,
  type RoomStatus,
  type UserId,
} from '@vuoo/domain';
import { and, count, eq, inArray, lte, ne, sql } from 'drizzle-orm';

import type { ParticipantJoinStore, ParticipantJoinUnit } from '../application/participant-join.js';
import type { ParticipantCredentialLookup } from '../realtime/participant-credentials.js';
import type { ParticipantPresenceStore } from '../realtime/presence-recorder.js';
import type { Database } from './database.js';
import { roomContextColumns, toRoomContext } from './room-repository.js';
import { participantSessions, participants, roomSessions, rooms } from './schema.js';

export function createParticipantJoinStore({ db }: Pick<Database, 'db'>): ParticipantJoinStore {
  return {
    inRoomTransactionByCode(publicCode, work) {
      return db.transaction(async (tx) => {
        // The same FOR UPDATE as close/restart: join and session switch do not interleave,
        // and concurrent joins in the same room respect the seat and nickname suffix.
        const [row] = await tx
          .select({
            id: rooms.id,
            status: rooms.status,
            locale: rooms.locale,
            maxParticipants: rooms.maxParticipants,
            experienceKey: rooms.experienceKey,
            createdBy: rooms.createdBy,
          })
          .from(rooms)
          .where(and(eq(rooms.publicCode, publicCode), ne(rooms.status, 'ARCHIVED')))
          .for('update');
        if (!row) return undefined;

        const unit: ParticipantJoinUnit = {
          room: {
            status: row.status as RoomStatus,
            locale: row.locale as Locale,
            maxParticipants: row.maxParticipants,
            experienceKey: row.experienceKey,
            createdBy: row.createdBy as UserId,
          },

          async activeSessionId() {
            const [session] = await tx
              .select({ id: roomSessions.id })
              .from(roomSessions)
              .where(and(eq(roomSessions.roomId, row.id), eq(roomSessions.status, 'ACTIVE')));
            return session?.id as RoomSessionId | undefined;
          },

          async deleteExpiredParticipants(roomSessionId, resumeCutoff) {
            // DISCONNECTED beyond the window without a recorded expiry (restart): deleted now (ADR-0012).
            await tx
              .delete(participants)
              .where(
                and(
                  eq(participants.roomSessionId, roomSessionId),
                  eq(participants.status, 'DISCONNECTED'),
                  lte(participants.lastSeenAt, resumeCutoff),
                ),
              );
          },

          async takenNicknameKeys(roomSessionId) {
            const rows = await tx
              .select({ key: participants.normalizedNickname })
              .from(participants)
              .where(eq(participants.roomSessionId, roomSessionId));
            return new Set(rows.map((r) => r.key));
          },

          async occupiedSeats(roomSessionId, resumeCutoff) {
            const [result] = await tx
              .select({ total: count() })
              .from(participants)
              .where(
                and(
                  eq(participants.roomSessionId, roomSessionId),
                  // DISCONNECTED beyond the window without a recorded EXPIRED (restart): no longer holds a seat.
                  // A null `last_seen_at` would yield NULL; the IS NOT NULL keeps the boolean expression.
                  sql`NOT (${participants.status} = 'DISCONNECTED' AND ${participants.lastSeenAt} IS NOT NULL AND ${participants.lastSeenAt} <= ${resumeCutoff})`,
                ),
              );
            return result?.total ?? 0;
          },

          async insertParticipant(participant) {
            await tx.insert(participants).values(participant);
          },

          async insertParticipantSession(credential) {
            await tx.insert(participantSessions).values(credential);
          },
        };
        return work(unit);
      });
    },
  };
}

export function createParticipantCredentialLookup({
  db,
}: Pick<Database, 'db'>): ParticipantCredentialLookup {
  return {
    async findParticipantCredential(tokenHash) {
      const [row] = await db
        .select({
          roomSessionId: participantSessions.roomSessionId,
          participantId: participantSessions.participantId,
          revokedAt: participantSessions.revokedAt,
          grantsHost: participantSessions.grantsHost,
          nickname: participants.nickname,
          participantStatus: participants.status,
          lastSeenAt: participants.lastSeenAt,
          sessionStatus: roomSessions.status,
          ...roomContextColumns,
        })
        .from(participantSessions)
        .innerJoin(participants, eq(participantSessions.participantId, participants.id))
        .innerJoin(roomSessions, eq(participantSessions.roomSessionId, roomSessions.id))
        .innerJoin(rooms, eq(roomSessions.roomId, rooms.id))
        .where(eq(participantSessions.tokenHash, tokenHash));
      return (
        row && {
          roomSessionId: row.roomSessionId as RoomSessionId,
          participantId: row.participantId as ParticipantId,
          nickname: row.nickname,
          participantStatus: row.participantStatus as ParticipantStatus,
          lastSeenAt: row.lastSeenAt,
          sessionStatus: row.sessionStatus as RoomSessionStatus,
          revokedAt: row.revokedAt,
          grantsHost: row.grantsHost,
          room: toRoomContext(row),
        }
      );
    },
  };
}

/**
 * Presence recorded by realtime: connection (CONNECTED) and drop (DISCONNECTED), with
 * `last_seen_at`, conditional on the origin state. An explicit exit or the expiry of the window deletes the
 * participant; its credentials go with it through the cascading foreign key (ADR-0012), so nothing stays valid in a
 * LiveRoom recreated later.
 */
export function createParticipantPresenceStore({
  db,
}: Pick<Database, 'db'>): ParticipantPresenceStore {
  return {
    async transition({ roomSessionId, participantId, from, to, at }) {
      if (from.length === 0) return false;
      const updated = await db
        .update(participants)
        .set({ status: to, lastSeenAt: at })
        .where(
          and(
            eq(participants.id, participantId),
            eq(participants.roomSessionId, roomSessionId),
            inArray(participants.status, [...from]),
          ),
        )
        .returning({ id: participants.id });
      return updated.length > 0;
    },

    async remove({ roomSessionId, participantId }) {
      const deleted = await db
        .delete(participants)
        .where(
          and(eq(participants.id, participantId), eq(participants.roomSessionId, roomSessionId)),
        )
        .returning({ id: participants.id });
      return deleted.length > 0;
    },
  };
}
