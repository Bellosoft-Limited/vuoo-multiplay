import { type RoomSessionId } from '@vuoo/domain';
import type { Locale } from '@vuoo/contracts';
import { and, desc, eq, sql } from 'drizzle-orm';

import type { PublicRoomStore } from '../application/public-catalog.js';
import type { Database } from './database.js';
import { participants, roomSessions, rooms } from './schema.js';

export function createPublicCatalogStore({ db }: Pick<Database, 'db'>): PublicRoomStore {
  return {
    async listPublicRooms(experienceKey, resumeCutoff, limit) {
      // Selected columns are only what the list shows: the owner (`created_by`) never leaves this query.
      const occupied =
        // Same seat rule as the join (`occupiedSeats`): a participant disconnected beyond the window holds none.
        sql`NOT (${participants.status} = 'DISCONNECTED' AND ${participants.lastSeenAt} IS NOT NULL AND ${participants.lastSeenAt} <= ${resumeCutoff})`;
      const rows = await db
        .select({
          roomId: rooms.id,
          roomSessionId: roomSessions.id,
          name: rooms.name,
          publicCode: rooms.publicCode,
          locale: rooms.locale,
          maxParticipants: rooms.maxParticipants,
          participantCount:
            sql<number>`count(${participants.id}) filter (where ${occupied})`.mapWith(Number),
        })
        .from(rooms)
        .innerJoin(
          roomSessions,
          and(eq(roomSessions.roomId, rooms.id), eq(roomSessions.status, 'ACTIVE')),
        )
        .leftJoin(participants, eq(participants.roomSessionId, roomSessions.id))
        .where(
          and(
            eq(rooms.experienceKey, experienceKey),
            eq(rooms.visibility, 'public'),
            eq(rooms.status, 'OPEN'),
          ),
        )
        .groupBy(rooms.id, roomSessions.id)
        .orderBy(desc(rooms.createdAt), desc(rooms.id))
        .limit(limit);
      return rows.map((row) => ({
        name: row.name,
        publicCode: row.publicCode,
        locale: row.locale as Locale,
        maxParticipants: row.maxParticipants,
        participantCount: row.participantCount,
        roomSessionId: row.roomSessionId as RoomSessionId,
      }));
    },
  };
}
