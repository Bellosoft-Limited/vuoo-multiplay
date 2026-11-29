import type { UserId, RoomId } from '@vuoo/domain';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { newRoom } from '../application/test-support-rooms.js';
import { createDatabase } from './database.js';
import { createRoomRepository } from './room-repository.js';
import { roomSessions, rooms, users } from './schema.js';
import { uuidv7 } from './uuid-v7.js';

// Integration: runs when DATABASE_URL points to a PostgreSQL with the migrations applied.
const databaseUrl = process.env['DATABASE_URL'];

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
/** Random code per test, so it does not collide with data from other runs. */
function randomCode(): string {
  return Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * 31)]).join('');
}

describe.skipIf(!databaseUrl)('room repository (integration)', () => {
  const database = createDatabase(databaseUrl ?? '', () => {});
  const repository = createRoomRepository(database);
  const adminA = uuidv7() as UserId;
  const adminB = uuidv7() as UserId;
  const createdRooms: string[] = [];

  beforeAll(async () => {
    await database.db.insert(users).values([
      { id: adminA, displayName: 'A', isOperator: true },
      { id: adminB, displayName: 'B', isOperator: true },
    ]);
  });

  afterAll(async () => {
    if (createdRooms.length > 0) {
      await database.db.delete(roomSessions).where(inArray(roomSessions.roomId, createdRooms));
      await database.db.delete(rooms).where(inArray(rooms.id, createdRooms));
    }
    await database.db.delete(users).where(inArray(users.id, [adminA, adminB]));
    await database.close();
  });

  async function createRoom(createdBy: UserId, publicCode = randomCode()) {
    const id = uuidv7() as RoomId;
    createdRooms.push(id);
    const result = await repository.insertRoom(newRoom({ id, createdBy, publicCode }));
    return { id, publicCode, result };
  }

  function insertSession(roomId: string, sequenceNumber: number, status = 'CREATED') {
    return database.db.insert(roomSessions).values({
      id: uuidv7(),
      roomId,
      sequenceNumber,
      status,
      closedAt: status === 'CLOSED' ? new Date() : null,
    });
  }

  it('creates a DRAFT room with a default limit of 100 and configuration in jsonb', async () => {
    const id = uuidv7() as RoomId;
    createdRooms.push(id);
    await repository.insertRoom(
      newRoom({ id, createdBy: adminA, publicCode: randomCode(), experienceConfig: { rounds: 3 } }),
    );
    expect(await repository.findRoomForAdministrator(adminA, id)).toMatchObject({
      id,
      status: 'DRAFT',
      maxParticipants: 100,
      experienceConfig: { rounds: 3 },
    });
  });

  it('stores the room locale and reads it back (ADR-0011)', async () => {
    for (const locale of ['pt-BR', 'en-GB'] as const) {
      const id = uuidv7() as RoomId;
      createdRooms.push(id);
      await repository.insertRoom(
        newRoom({ id, createdBy: adminA, publicCode: randomCode(), locale }),
      );
      expect(await repository.findRoomForAdministrator(adminA, id)).toMatchObject({ locale });
    }
  });

  it('a room inserted without a locale (a row from before the column) is en-GB', async () => {
    const id = uuidv7() as RoomId;
    createdRooms.push(id);
    await database.db.insert(rooms).values({
      id,
      publicCode: randomCode(),
      name: 'x',
      createdBy: adminA,
      experienceKey: 'vuoo.sample',
      experienceConfig: {},
    });
    expect(await repository.findRoomForAdministrator(adminA, id)).toMatchObject({
      locale: 'en-GB',
    });
  });

  it('administrator B neither finds nor lists the room of administrator A (ADR-0003)', async () => {
    const { id } = await createRoom(adminA);
    expect(await repository.findRoomForAdministrator(adminB, id)).toBeUndefined();
    expect((await repository.listRoomsForAdministrator(adminB)).map((r) => r.id)).not.toContain(id);
    expect((await repository.listRoomsForAdministrator(adminA)).map((r) => r.id)).toContain(id);
  });

  it('lists the most recent rooms first', async () => {
    const older = uuidv7() as RoomId;
    const newer = uuidv7() as RoomId;
    createdRooms.push(older, newer);
    await repository.insertRoom(
      newRoom({
        id: older,
        createdBy: adminB,
        publicCode: randomCode(),
        createdAt: new Date('2026-01-01T00:00:00Z'),
      }),
    );
    await repository.insertRoom(
      newRoom({
        id: newer,
        createdBy: adminB,
        publicCode: randomCode(),
        createdAt: new Date('2026-02-01T00:00:00Z'),
      }),
    );
    const ids = (await repository.listRoomsForAdministrator(adminB)).map((r) => r.id);
    expect(ids.indexOf(newer)).toBeLessThan(ids.indexOf(older));
  });

  it('public_code is unique among non-archived rooms and reusable after archiving (ADR-0006)', async () => {
    const first = await createRoom(adminA);
    expect((await createRoom(adminB, first.publicCode)).result).toBe('PUBLIC_CODE_TAKEN');

    await database.db.update(rooms).set({ status: 'ARCHIVED' }).where(eq(rooms.id, first.id));
    expect((await createRoom(adminB, first.publicCode)).result).toBe('CREATED');
  });

  it('o banco recusa public_code fora do formato, status desconhecido e nome vazio', async () => {
    const base = {
      createdBy: adminA,
      experienceKey: 'vuoo.sample',
      experienceConfig: {},
      name: 'x',
    };
    for (const invalid of [
      { publicCode: 'ABC0DE' },
      { publicCode: 'abc234' },
      { publicCode: randomCode(), status: 'PAUSED' },
      { publicCode: randomCode(), name: '   ' },
      { publicCode: randomCode(), maxParticipants: 0 },
      { publicCode: randomCode(), locale: 'fr-FR' },
      { publicCode: randomCode(), locale: 'pt-br' },
    ]) {
      const id = uuidv7();
      createdRooms.push(id);
      await expect(database.db.insert(rooms).values({ id, ...base, ...invalid })).rejects.toThrow();
    }
  });

  it('the database rejects a room of a non-existent administrator', async () => {
    const id = uuidv7() as RoomId;
    createdRooms.push(id);
    await expect(
      repository.insertRoom(
        newRoom({ id, createdBy: uuidv7() as UserId, publicCode: randomCode() }),
      ),
    ).rejects.toThrow();
  });

  it('allows only one non-closed session per room', async () => {
    const { id } = await createRoom(adminA);
    await insertSession(id, 1, 'ACTIVE');
    await expect(insertSession(id, 2, 'CREATED')).rejects.toThrow();

    await database.db
      .update(roomSessions)
      .set({ status: 'CLOSED', closedAt: new Date() })
      .where(eq(roomSessions.roomId, id));
    await expect(insertSession(id, 2, 'CREATED')).resolves.toBeDefined();
  });

  it('rejects a repeated sequence_number in the same room', async () => {
    const { id } = await createRoom(adminA);
    await insertSession(id, 1, 'CLOSED');
    await expect(insertSession(id, 1, 'CLOSED')).rejects.toThrow();
  });

  it('rejects an unknown session status and a closed_at inconsistent with the status', async () => {
    const { id } = await createRoom(adminA);
    await expect(insertSession(id, 1, 'PAUSED')).rejects.toThrow();
    await expect(
      database.db
        .insert(roomSessions)
        .values({ id: uuidv7(), roomId: id, sequenceNumber: 2, status: 'CLOSED' }),
    ).rejects.toThrow();
  });

  it('a session without a room is rejected', async () => {
    await expect(insertSession(uuidv7(), 1)).rejects.toThrow();
  });

  it('tables use timestamptz and the per-administrator index exists', async () => {
    const types = await database.db.execute<{ data_type: string }>(
      sql`SELECT DISTINCT data_type FROM information_schema.columns
          WHERE table_name IN ('rooms', 'room_sessions') AND column_name LIKE '%_at'`,
    );
    expect(types.rows.map((row) => row.data_type)).toEqual(['timestamp with time zone']);
    const indexes = await database.db.execute<{ indexname: string }>(
      sql`SELECT indexname FROM pg_indexes WHERE tablename IN ('rooms', 'room_sessions')`,
    );
    expect(indexes.rows.map((row) => row.indexname)).toEqual(
      expect.arrayContaining([
        'rooms_created_by_idx',
        'rooms_public_code_active_unique',
        'room_sessions_one_unfinished_per_room',
        'room_sessions_room_sequence_unique',
      ]),
    );
  });
});
