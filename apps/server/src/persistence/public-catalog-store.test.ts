import type { RoomId, UserId } from '@vuoo/domain';
import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { newRoom } from '../application/test-support-rooms.js';
import { createDatabase } from './database.js';
import { createPublicCatalogStore } from './public-catalog-store.js';
import { createRoomRepository } from './room-repository.js';
import { participants, roomSessions, rooms, users } from './schema.js';
import { uuidv7 } from './uuid-v7.js';

// Integration: runs when DATABASE_URL points to a PostgreSQL with the migrations applied (0008_room_visibility).
const databaseUrl = process.env['DATABASE_URL'];

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
function randomCode(): string {
  return Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * 31)]).join('');
}

describe.skipIf(!databaseUrl)('public catalog store (integration)', () => {
  const database = createDatabase(databaseUrl ?? '', () => {});
  const repository = createRoomRepository(database);
  const store = createPublicCatalogStore(database);
  const owner = uuidv7() as UserId;
  /** Unique per run, so rooms of other runs and suites never show up in the list. */
  const experienceKey = `vuoo.catalogtest${Math.random().toString(36).slice(2, 8)}`;
  const createdRooms: string[] = [];
  const cutoff = new Date('2026-11-28T11:59:00Z');

  beforeAll(async () => {
    await database.db.insert(users).values({ id: owner, displayName: 'Owner' });
  });

  afterAll(async () => {
    if (createdRooms.length > 0) {
      const sessionIds = (
        await database.db
          .select({ id: roomSessions.id })
          .from(roomSessions)
          .where(inArray(roomSessions.roomId, createdRooms))
      ).map((row) => row.id);
      if (sessionIds.length > 0) {
        await database.db
          .delete(participants)
          .where(inArray(participants.roomSessionId, sessionIds));
        await database.db.delete(roomSessions).where(inArray(roomSessions.id, sessionIds));
      }
      await database.db.delete(rooms).where(inArray(rooms.id, createdRooms));
    }
    await database.db.delete(users).where(inArray(users.id, [owner]));
    await database.close();
  });

  async function addRoom(
    options: {
      visibility?: 'public' | 'private';
      status?: 'DRAFT' | 'OPEN' | 'CLOSED' | 'ARCHIVED';
      session?: 'ACTIVE' | 'CLOSED' | 'none';
      key?: string;
      createdAt?: Date;
      maxParticipants?: number;
    } = {},
  ) {
    const { visibility = 'public', status = 'OPEN', session = 'ACTIVE' } = options;
    const id = uuidv7() as RoomId;
    createdRooms.push(id);
    await repository.insertRoom(
      newRoom({
        id,
        createdBy: owner,
        publicCode: randomCode(),
        experienceKey: options.key ?? experienceKey,
        visibility,
        name: `Room ${id.slice(-6)}`,
        ...(options.createdAt ? { createdAt: options.createdAt } : {}),
        ...(options.maxParticipants ? { maxParticipants: options.maxParticipants } : {}),
      }),
    );
    await database.db
      .update(rooms)
      .set({ status })
      .where(inArray(rooms.id, [id]));
    let sessionId: string | undefined;
    if (session !== 'none') {
      sessionId = uuidv7();
      await database.db.insert(roomSessions).values({
        id: sessionId,
        roomId: id,
        sequenceNumber: 1,
        status: session,
        closedAt: session === 'CLOSED' ? new Date() : null,
      });
    }
    return { id, sessionId };
  }

  async function addParticipant(
    roomSessionId: string,
    status: 'JOINING' | 'CONNECTED' | 'DISCONNECTED',
    lastSeenAt: Date | null = null,
  ) {
    const nickname = `p${uuidv7().slice(-10)}`;
    await database.db.insert(participants).values({
      id: uuidv7(),
      roomSessionId,
      nickname,
      normalizedNickname: nickname,
      status,
      lastSeenAt,
    });
  }

  const list = (key = experienceKey) => store.listPublicRooms(key, cutoff, 100);

  it('lists a public room that is open with an active session, with its fields and no owner', async () => {
    const { id, sessionId } = await addRoom({ maxParticipants: 12 });
    const room = await repository.findRoomForAdministrator(owner, id);
    const rows = await list();
    // roomSessionId is internal (in-progress lookup); the public catalog use case drops it.
    expect(rows).toEqual([
      {
        name: room?.name,
        publicCode: room?.publicCode,
        locale: 'en-GB',
        maxParticipants: 12,
        participantCount: 0,
        roomSessionId: sessionId,
      },
    ]);
    expect(Object.keys(rows[0] ?? {})).not.toContain('createdBy');
  });

  it('never lists a private room, nor a room that is not OPEN with an ACTIVE session', async () => {
    await addRoom({ visibility: 'private' });
    await addRoom({ status: 'DRAFT', session: 'none' });
    await addRoom({ status: 'CLOSED', session: 'CLOSED' });
    await addRoom({ status: 'ARCHIVED', session: 'CLOSED' });
    await addRoom({ status: 'OPEN', session: 'CLOSED' });
    expect(await list()).toHaveLength(1);
  });

  it('lists only the requested experience, most recent first', async () => {
    const older = await addRoom({ createdAt: new Date('2026-11-01T00:00:00Z') });
    const newer = await addRoom({ createdAt: new Date('2026-11-02T00:00:00Z') });
    await addRoom({ key: `${experienceKey}x` });
    const names = (await list()).map((row) => row.name);
    expect(names.indexOf(`Room ${newer.id.slice(-6)}`)).toBeLessThan(
      names.indexOf(`Room ${older.id.slice(-6)}`),
    );
    expect(await list(`${experienceKey}x`)).toHaveLength(1);
  });

  it('counts the seats the join counts: long-disconnected participants hold none', async () => {
    const { id, sessionId } = await addRoom({ createdAt: new Date('2027-01-01T00:00:00Z') });
    const session = sessionId ?? '';
    await addParticipant(session, 'JOINING');
    await addParticipant(session, 'CONNECTED');
    await addParticipant(session, 'DISCONNECTED', new Date('2026-11-28T11:59:30Z'));
    await addParticipant(session, 'DISCONNECTED', new Date('2026-11-28T11:00:00Z'));
    const [row] = await list();
    expect(row?.name).toBe(`Room ${id.slice(-6)}`);
    expect(row?.participantCount).toBe(3);
  });

  it('respects the limit', async () => {
    await addRoom();
    await addRoom();
    expect((await store.listPublicRooms(experienceKey, cutoff, 1)).length).toBe(1);
  });
});
