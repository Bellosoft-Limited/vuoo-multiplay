import {
  ROOM_STATUSES_IN_LIMIT,
  type RoomId,
  type RoomSessionId,
  type RoomSessionStatus,
  type UserId,
} from '@vuoo/domain';
import { and, count, eq, inArray, isNull, lte, ne, sql } from 'drizzle-orm';

import type { AdminRoomSessionLookup } from '../application/admin-realtime-credential.js';
import type { RoomLifecycleStore, RoomLifecycleUnit } from '../application/room-lifecycle.js';
import type { DisplayCredentialLookup } from '../realtime/display-credentials.js';
import type { Database } from './database.js';
import { roomContextColumns, toRoomContext, toRoomRecord } from './room-repository.js';
import { displayCredentials, participants, roomSessions, rooms, users } from './schema.js';

const UNFINISHED = ['CREATED', 'ACTIVE', 'CLOSING'];

export function createRoomLifecycleStore({ db }: Pick<Database, 'db'>): RoomLifecycleStore {
  return {
    async findExpiredSessionCandidates(openedAtOrBefore) {
      // No owner filter: only the expiry process calls it (ADR-0006); the owner comes in for the lock.
      const rows = await db
        .select({ roomId: rooms.id, administratorId: rooms.createdBy })
        .from(roomSessions)
        .innerJoin(rooms, eq(roomSessions.roomId, rooms.id))
        .where(
          and(
            eq(rooms.status, 'OPEN'),
            eq(roomSessions.status, 'ACTIVE'),
            lte(roomSessions.openedAt, openedAtOrBefore),
          ),
        );
      return rows.map((row) => ({
        roomId: row.roomId as RoomId,
        administratorId: row.administratorId as UserId,
      }));
    },

    inRoomTransaction(administratorId, roomId, work) {
      return db.transaction(async (tx) => {
        // FOR UPDATE serializes concurrent operations on the same room; the owner filter comes first (ADR-0003).
        const [row] = await tx
          .select()
          .from(rooms)
          .where(and(eq(rooms.id, roomId), eq(rooms.createdBy, administratorId)))
          .for('update');
        if (!row) return undefined;

        const unit: RoomLifecycleUnit = {
          room: toRoomRecord(row),

          async unfinishedSession() {
            const [session] = await tx
              .select()
              .from(roomSessions)
              .where(
                and(eq(roomSessions.roomId, roomId), inArray(roomSessions.status, UNFINISHED)),
              );
            return (
              session && {
                id: session.id as RoomSessionId,
                sequenceNumber: session.sequenceNumber,
                status: session.status as RoomSessionStatus,
                openedAt: session.openedAt,
              }
            );
          },

          async nextSequenceNumber() {
            const [result] = await tx
              .select({
                next: sql<number>`coalesce(max(${roomSessions.sequenceNumber}), 0) + 1`.mapWith(
                  Number,
                ),
              })
              .from(roomSessions)
              .where(eq(roomSessions.roomId, roomId));
            return result?.next ?? 1;
          },

          async updateRoomStatus(status, at) {
            await tx.update(rooms).set({ status, updatedAt: at }).where(eq(rooms.id, roomId));
          },

          async insertActiveSession(session) {
            await tx.insert(roomSessions).values({ ...session, roomId, status: 'ACTIVE' });
          },

          async closeSession(sessionId, closedAt) {
            await tx
              .update(roomSessions)
              .set({ status: 'CLOSED', closedAt })
              .where(and(eq(roomSessions.id, sessionId), eq(roomSessions.roomId, roomId)));
          },

          async insertDisplayCredential(credential) {
            await tx.insert(displayCredentials).values(credential);
          },

          async revokeDisplayCredentials(roomSessionId, revokedAt) {
            await tx
              .update(displayCredentials)
              .set({ revokedAt })
              .where(
                and(
                  eq(displayCredentials.roomSessionId, roomSessionId),
                  isNull(displayCredentials.revokedAt),
                ),
              );
          },

          async deleteParticipants(roomSessionId) {
            // The credentials follow through the cascading foreign key (ADR-0012).
            await tx.delete(participants).where(eq(participants.roomSessionId, roomSessionId));
          },

          async countOtherRoomsInLimit() {
            // Same lock as a creation (room-repository.ts), so the two cannot both pass the limit.
            await tx
              .select({ id: users.id })
              .from(users)
              .where(eq(users.id, administratorId))
              .for('update');
            const [result] = await tx
              .select({ total: count() })
              .from(rooms)
              .where(
                and(
                  eq(rooms.createdBy, administratorId),
                  ne(rooms.id, roomId),
                  inArray(rooms.status, [...ROOM_STATUSES_IN_LIMIT]),
                ),
              );
            return result?.total ?? 0;
          },
        };
        return work(unit);
      });
    },
  };
}

export function createDisplayCredentialLookup({
  db,
}: Pick<Database, 'db'>): DisplayCredentialLookup {
  return {
    async findDisplayCredential(tokenHash) {
      const [row] = await db
        .select({
          roomSessionId: displayCredentials.roomSessionId,
          revokedAt: displayCredentials.revokedAt,
          sessionStatus: roomSessions.status,
          ...roomContextColumns,
        })
        .from(displayCredentials)
        .innerJoin(roomSessions, eq(displayCredentials.roomSessionId, roomSessions.id))
        .innerJoin(rooms, eq(roomSessions.roomId, rooms.id))
        .where(eq(displayCredentials.tokenHash, tokenHash));
      return (
        row && {
          roomSessionId: row.roomSessionId as RoomSessionId,
          sessionStatus: row.sessionStatus as RoomSessionStatus,
          revokedAt: row.revokedAt,
          room: toRoomContext(row),
        }
      );
    },
  };
}

/** The administrator's room and its ACTIVE session, for the Admin credential in realtime (ADR-0004). */
export function createAdminRoomSessionLookup({ db }: Pick<Database, 'db'>): AdminRoomSessionLookup {
  return {
    async findRoomWithActiveSession(administratorId: UserId, roomId: RoomId) {
      const [row] = await db
        .select({
          room: rooms,
          sessionId: roomSessions.id,
          sequenceNumber: roomSessions.sequenceNumber,
        })
        .from(rooms)
        .leftJoin(
          roomSessions,
          and(eq(roomSessions.roomId, rooms.id), eq(roomSessions.status, 'ACTIVE')),
        )
        .where(and(eq(rooms.id, roomId), eq(rooms.createdBy, administratorId)));
      if (!row) return undefined;
      return {
        room: toRoomRecord(row.room),
        activeSession:
          row.sessionId !== null && row.sequenceNumber !== null
            ? { id: row.sessionId as RoomSessionId, sequenceNumber: row.sequenceNumber }
            : undefined,
      };
    },
  };
}
