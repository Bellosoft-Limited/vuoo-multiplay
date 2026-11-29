import type { Locale } from '@vuoo/contracts';
import {
  ROOM_STATUSES_IN_LIMIT,
  type RoomId,
  type RoomStatus,
  type RoomVisibility,
  type UserId,
} from '@vuoo/domain';
import type { RoomContext } from '@vuoo/multiplayer-core';
import { and, asc, count, desc, eq, gt, inArray, ne } from 'drizzle-orm';

import type { RoomCreationUnit, RoomRecord, RoomRepository } from '../application/rooms.js';
import type { Database } from './database.js';
import { uniqueViolationConstraint } from './pg-errors.js';
import { roomSessions, rooms, users } from './schema.js';

export function toRoomRecord(row: typeof rooms.$inferSelect): RoomRecord {
  return {
    id: row.id as RoomId,
    publicCode: row.publicCode,
    name: row.name,
    status: row.status as RoomStatus,
    createdBy: row.createdBy as UserId,
    experienceKey: row.experienceKey,
    experienceConfig: row.experienceConfig as Record<string, unknown>,
    locale: row.locale as Locale,
    maxParticipants: row.maxParticipants,
    visibility: row.visibility as RoomVisibility,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Room context columns that realtime reads together with the credential (docs/realtime-protocol.md §6). */
export const roomContextColumns = {
  roomId: rooms.id,
  roomName: rooms.name,
  roomStatus: rooms.status,
  publicCode: rooms.publicCode,
  locale: rooms.locale,
  maxParticipants: rooms.maxParticipants,
  sessionSequenceNumber: roomSessions.sequenceNumber,
};

export function toRoomContext(row: {
  roomId: string;
  roomName: string;
  roomStatus: string;
  publicCode: string;
  locale: string;
  maxParticipants: number;
  sessionSequenceNumber: number;
}): RoomContext {
  return {
    roomId: row.roomId as RoomId,
    name: row.roomName,
    status: row.roomStatus as RoomStatus,
    publicCode: row.publicCode,
    locale: row.locale as Locale,
    maxParticipants: row.maxParticipants,
    sessionSequenceNumber: row.sessionSequenceNumber,
  };
}

export function createRoomRepository({ db }: Pick<Database, 'db'>): RoomRepository {
  /** Insert that reports a taken public code instead of throwing, for any executor (pool or transaction). */
  async function insert(
    executor: Pick<typeof db, 'insert' | 'transaction'>,
    room: Parameters<RoomRepository['insertRoom']>[0],
  ) {
    try {
      // A savepoint when `executor` is a transaction: the unique violation must not abort the outer one.
      await executor.transaction((nested) =>
        nested.insert(rooms).values({ ...room, updatedAt: room.createdAt }),
      );
      return 'CREATED' as const;
    } catch (error) {
      if (uniqueViolationConstraint(error) === 'rooms_public_code_active_unique') {
        return 'PUBLIC_CODE_TAKEN' as const;
      }
      throw error;
    }
  }

  return {
    insertRoom: (room) => insert(db, room),

    inCreationTransaction(userId, work) {
      return db.transaction(async (tx) => {
        // The lock on the user serialises their creations: counting and inserting cannot interleave (ADR-0006).
        await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
        const unit: RoomCreationUnit = {
          async countOpenRooms() {
            const [result] = await tx
              .select({ total: count() })
              .from(rooms)
              .where(
                and(
                  eq(rooms.createdBy, userId),
                  inArray(rooms.status, [...ROOM_STATUSES_IN_LIMIT]),
                ),
              );
            return result?.total ?? 0;
          },
          async creationsSince(since) {
            const rows = await tx
              .select({ createdAt: rooms.createdAt })
              .from(rooms)
              .where(and(eq(rooms.createdBy, userId), gt(rooms.createdAt, since)))
              .orderBy(asc(rooms.createdAt));
            return rows.map((row) => row.createdAt);
          },
          insertRoom: (room) => insert(tx, room),
        };
        return work(unit);
      });
    },

    async updateRoomVisibility(administratorId, roomId, visibility, at) {
      // The guard repeats the use case rule (not archived) for the race with an archive in between.
      const [row] = await db
        .update(rooms)
        .set({ visibility, updatedAt: at })
        .where(
          and(
            eq(rooms.id, roomId),
            eq(rooms.createdBy, administratorId),
            ne(rooms.status, 'ARCHIVED'),
          ),
        )
        .returning();
      return row && toRoomRecord(row);
    },

    async findRoomForAdministrator(administratorId, roomId) {
      const [row] = await db
        .select()
        .from(rooms)
        .where(and(eq(rooms.id, roomId), eq(rooms.createdBy, administratorId)));
      return row && toRoomRecord(row);
    },

    async listRoomsForAdministrator(administratorId) {
      const rows = await db
        .select()
        .from(rooms)
        .where(eq(rooms.createdBy, administratorId))
        .orderBy(desc(rooms.createdAt), desc(rooms.id));
      return rows.map(toRoomRecord);
    },
  };
}
