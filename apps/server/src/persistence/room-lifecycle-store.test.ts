import type { UserId, RoomId, RoomSessionId } from '@vuoo/domain';
import { asc, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createRoomLifecycle } from '../application/room-lifecycle.js';
import { newRoom } from '../application/test-support-rooms.js';
import { createDisplayCredentialResolver } from '../realtime/display-credentials.js';
import { hashToken } from '../security/tokens.js';
import { createDatabase } from './database.js';
import { createDisplayCredentialLookup, createRoomLifecycleStore } from './room-lifecycle-store.js';
import { createRoomRepository } from './room-repository.js';
import { displayCredentials, roomSessions, rooms, users } from './schema.js';
import { uuidv7 } from './uuid-v7.js';

// Integration: runs when DATABASE_URL points to a PostgreSQL with the migrations applied.
const databaseUrl = process.env['DATABASE_URL'];

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const randomCode = () =>
  Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * 31)]).join('');

describe.skipIf(!databaseUrl)('room lifecycle in PostgreSQL (integration)', () => {
  const database = createDatabase(databaseUrl ?? '', () => {});
  const roomRepository = createRoomRepository(database);
  const store = createRoomLifecycleStore(database);
  const lifecycle = createRoomLifecycle({
    store,
    generateId: () => uuidv7(),
    now: () => new Date(),
  });
  const resolver = createDisplayCredentialResolver(createDisplayCredentialLookup(database));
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
      const sessions = await database.db
        .select({ id: roomSessions.id })
        .from(roomSessions)
        .where(inArray(roomSessions.roomId, createdRooms));
      if (sessions.length > 0) {
        await database.db.delete(displayCredentials).where(
          inArray(
            displayCredentials.roomSessionId,
            sessions.map((s) => s.id),
          ),
        );
      }
      await database.db.delete(roomSessions).where(inArray(roomSessions.roomId, createdRooms));
      await database.db.delete(rooms).where(inArray(rooms.id, createdRooms));
    }
    await database.db.delete(users).where(inArray(users.id, [adminA, adminB]));
    await database.close();
  });

  async function createRoom(): Promise<RoomId> {
    const id = uuidv7() as RoomId;
    createdRooms.push(id);
    await roomRepository.insertRoom(newRoom({ id, createdBy: adminA, publicCode: randomCode() }));
    return id;
  }

  const sessionsOf = (roomId: RoomId) =>
    database.db
      .select()
      .from(roomSessions)
      .where(eq(roomSessions.roomId, roomId))
      .orderBy(asc(roomSessions.sequenceNumber));

  /** The Display credential of a session, issued as the pairing exchange does. */
  async function pair(roomId: RoomId, sessionId: RoomSessionId) {
    const result = await lifecycle.issueDisplayCredential(adminA, roomId, sessionId);
    if (!result.ok) throw new Error(result.code);
    return result.displayCredential;
  }

  /** Opens the room and pairs a Display with its session. */
  async function open(roomId: RoomId) {
    const result = await lifecycle.open(adminA, roomId);
    if (!result.ok) throw new Error(result.code);
    return { ...result, displayCredential: await pair(roomId, result.session.id) };
  }

  it('opening records room OPEN, session 1 ACTIVE and only the credential hash', async () => {
    const roomId = await createRoom();
    const { displayCredential, session } = await open(roomId);

    const [room] = await database.db.select().from(rooms).where(eq(rooms.id, roomId));
    expect(room?.status).toBe('OPEN');
    expect(await sessionsOf(roomId)).toMatchObject([{ sequenceNumber: 1, status: 'ACTIVE' }]);
    const stored = await database.db
      .select()
      .from(displayCredentials)
      .where(eq(displayCredentials.roomSessionId, session.id));
    expect(stored).toHaveLength(1);
    expect(stored[0]?.tokenHash).toBe(hashToken(displayCredential));
    expect(JSON.stringify(stored)).not.toContain(displayCredential);
    expect(await resolver.resolve(displayCredential)).toEqual({
      ok: true,
      identity: {
        clientType: 'DISPLAY',
        roomSessionId: session.id,
        room: {
          roomId,
          name: room?.name,
          status: 'OPEN',
          publicCode: room?.publicCode,
          maxParticipants: room?.maxParticipants,
          locale: room?.locale,
          sessionSequenceNumber: 1,
        },
      },
    });
  });

  it('closing closes the session with closed_at and revokes the credential; reopening creates session 2', async () => {
    const roomId = await createRoom();
    const { displayCredential } = await open(roomId);

    expect(await lifecycle.close(adminA, roomId)).toMatchObject({ ok: true });
    expect(await resolver.resolve(displayCredential)).toMatchObject({ code: 'SESSION_EXPIRED' });
    const [closed] = await sessionsOf(roomId);
    expect(closed?.status).toBe('CLOSED');
    expect(closed?.closedAt).toBeInstanceOf(Date);

    await open(roomId);
    expect((await sessionsOf(roomId)).map((s) => [s.sequenceNumber, s.status])).toEqual([
      [1, 'CLOSED'],
      [2, 'ACTIVE'],
    ]);
  });

  it('restarting switches the session in one transaction and revokes the previous credential', async () => {
    const roomId = await createRoom();
    const first = await open(roomId);
    const restarted = await lifecycle.restart(adminA, roomId);
    if (!restarted.ok) throw new Error(restarted.code);
    const restartedCredential = await pair(roomId, restarted.session.id);

    expect((await sessionsOf(roomId)).map((s) => s.status)).toEqual(['CLOSED', 'ACTIVE']);
    expect(await resolver.resolve(first.displayCredential)).toMatchObject({
      code: 'SESSION_EXPIRED',
    });
    expect(await resolver.resolve(restartedCredential)).toMatchObject({ ok: true });
  });

  it('pairing again revokes the previous Display credential and a stale session gets none', async () => {
    const roomId = await createRoom();
    const first = await open(roomId);
    const second = await pair(roomId, first.session.id);

    expect(await resolver.resolve(first.displayCredential)).toMatchObject({
      code: 'SESSION_EXPIRED',
    });
    expect(await resolver.resolve(second)).toMatchObject({ ok: true });

    // A code issued for the first session is worth nothing once the room restarted.
    const restarted = await lifecycle.restart(adminA, roomId);
    if (!restarted.ok) throw new Error(restarted.code);
    expect(await lifecycle.issueDisplayCredential(adminA, roomId, first.session.id)).toEqual({
      ok: false,
      code: 'ROOM_NOT_OPEN',
    });
    // Another administrator never gets a credential for the room (ADR-0003).
    expect(await lifecycle.issueDisplayCredential(adminB, roomId, restarted.session.id)).toEqual({
      ok: false,
      code: 'ROOM_NOT_FOUND',
    });
  });

  it('a failure midway through the transaction undoes everything (rollback)', async () => {
    const roomId = await createRoom();
    const first = await open(roomId);

    await expect(
      store.inRoomTransaction(adminA, roomId, async (unit) => {
        const session = await unit.unfinishedSession();
        if (!session) throw new Error('expected session');
        await unit.revokeDisplayCredentials(session.id, new Date());
        await unit.closeSession(session.id, new Date());
        await unit.updateRoomStatus('CLOSED', new Date());
        throw new Error('falha simulada');
      }),
    ).rejects.toThrow('falha simulada');

    const [room] = await database.db.select().from(rooms).where(eq(rooms.id, roomId));
    expect(room?.status).toBe('OPEN');
    expect((await sessionsOf(roomId)).map((s) => s.status)).toEqual(['ACTIVE']);
    expect(await resolver.resolve(first.displayCredential)).toMatchObject({ ok: true });
  });

  it('concurrent openings of the same room create a single session (FOR UPDATE)', async () => {
    const roomId = await createRoom();
    const results = await Promise.all([
      lifecycle.open(adminA, roomId),
      lifecycle.open(adminA, roomId),
      lifecycle.open(adminA, roomId),
    ]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([
      { ok: false, code: 'INVALID_STATE_TRANSITION' },
      { ok: false, code: 'INVALID_STATE_TRANSITION' },
    ]);
    expect(await sessionsOf(roomId)).toHaveLength(1);
  });

  it('administrator B does not operate on room of A and nothing changes (ADR-0003)', async () => {
    const roomId = await createRoom();
    expect(await lifecycle.open(adminB, roomId)).toEqual({ ok: false, code: 'ROOM_NOT_FOUND' });
    expect(await store.inRoomTransaction(adminB, roomId, () => Promise.resolve('executou'))).toBe(
      undefined,
    );
    expect(await sessionsOf(roomId)).toHaveLength(0);
  });

  it('the database rejects a duplicate token_hash and a non-existent session credential', async () => {
    const roomId = await createRoom();
    const { session } = await open(roomId);
    const tokenHash = hashToken(`dup-${uuidv7()}`);
    await database.db
      .insert(displayCredentials)
      .values({ id: uuidv7(), roomSessionId: session.id, tokenHash });

    await expect(
      database.db
        .insert(displayCredentials)
        .values({ id: uuidv7(), roomSessionId: session.id, tokenHash }),
    ).rejects.toThrow();
    await expect(
      database.db.insert(displayCredentials).values({
        id: uuidv7(),
        roomSessionId: uuidv7() as RoomSessionId,
        tokenHash: hashToken(`orfa-${uuidv7()}`),
      }),
    ).rejects.toThrow();
  });
});
