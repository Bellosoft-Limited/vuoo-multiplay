import type { UserId, ParticipantId, RoomId, RoomSessionId } from '@vuoo/domain';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createParticipantJoin } from '../application/participant-join.js';
import { createRoomLifecycle } from '../application/room-lifecycle.js';
import { newRoom } from '../application/test-support-rooms.js';
import { createParticipantCredentialResolver } from '../realtime/participant-credentials.js';
import { createPresenceRecorder } from '../realtime/presence-recorder.js';
import { hashToken } from '../security/tokens.js';
import { createDatabase } from './database.js';
import {
  createParticipantCredentialLookup,
  createParticipantJoinStore,
  createParticipantPresenceStore,
} from './participant-store.js';
import { createRoomLifecycleStore } from './room-lifecycle-store.js';
import { createRoomRepository } from './room-repository.js';
import {
  displayCredentials,
  participantSessions,
  participants,
  roomSessions,
  rooms,
  users,
} from './schema.js';
import { uuidv7 } from './uuid-v7.js';

// Integration: runs when DATABASE_URL points to a PostgreSQL with the migrations applied.
const databaseUrl = process.env['DATABASE_URL'];

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const randomCode = () =>
  Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * 31)]).join('');

describe.skipIf(!databaseUrl)('participants in PostgreSQL (integration)', () => {
  const database = createDatabase(databaseUrl ?? '', () => {});
  const roomRepository = createRoomRepository(database);
  const lifecycle = createRoomLifecycle({
    store: createRoomLifecycleStore(database),
    generateId: () => uuidv7(),
    now: () => new Date(),
  });
  const participantJoin = createParticipantJoin({
    store: createParticipantJoinStore(database),
    manifestOf: () => undefined,
    generateId: () => uuidv7(),
    now: () => new Date(),
  });
  const resolver = createParticipantCredentialResolver(createParticipantCredentialLookup(database));
  const presenceStore = createParticipantPresenceStore(database);
  const presence = createPresenceRecorder({
    store: presenceStore,
    logger: { error: () => {}, warn: () => {} },
  });
  /** Realtime path: first connection and then explicit exit. */
  async function connectAndLeave(roomSessionId: string, participantId: string) {
    const ids = {
      roomSessionId: roomSessionId as RoomSessionId,
      participantId: participantId as ParticipantId,
    };
    presence.record({ ...ids, action: 'connect', at: new Date() });
    presence.record({ ...ids, action: 'leave', at: new Date() });
    await presence.settled();
  }
  async function statusOf(participantId: string) {
    const [row] = await database.db
      .select({ status: participants.status })
      .from(participants)
      .where(eq(participants.id, participantId));
    return row;
  }
  async function lastSeenOf(participantId: string) {
    const [row] = await database.db
      .select({ status: participants.status, lastSeenAt: participants.lastSeenAt })
      .from(participants)
      .where(eq(participants.id, participantId));
    return row;
  }
  const admin = uuidv7() as UserId;
  const createdRooms: string[] = [];

  beforeAll(async () => {
    await database.db.insert(users).values({ id: admin, displayName: 'P', isOperator: true });
  });

  afterAll(async () => {
    if (createdRooms.length > 0) {
      const sessionIds = (
        await database.db
          .select({ id: roomSessions.id })
          .from(roomSessions)
          .where(inArray(roomSessions.roomId, createdRooms))
      ).map((s) => s.id);
      if (sessionIds.length > 0) {
        await database.db
          .delete(participantSessions)
          .where(inArray(participantSessions.roomSessionId, sessionIds));
        await database.db
          .delete(participants)
          .where(inArray(participants.roomSessionId, sessionIds));
        await database.db
          .delete(displayCredentials)
          .where(inArray(displayCredentials.roomSessionId, sessionIds));
      }
      await database.db.delete(roomSessions).where(inArray(roomSessions.roomId, createdRooms));
      await database.db.delete(rooms).where(inArray(rooms.id, createdRooms));
    }
    await database.db.delete(users).where(eq(users.id, admin));
    await database.close();
  });

  async function createRoom(maxParticipants = 100, publicCode = randomCode()) {
    const id = uuidv7() as RoomId;
    createdRooms.push(id);
    const inserted = await roomRepository.insertRoom(
      newRoom({ id, createdBy: admin, publicCode, maxParticipants }),
    );
    if (inserted !== 'CREATED') throw new Error(inserted);
    return { id, publicCode };
  }

  async function openRoom(maxParticipants = 100) {
    const room = await createRoom(maxParticipants);
    const opened = await lifecycle.open(admin, room.id);
    if (!opened.ok) throw new Error(opened.code);
    return { ...room, sessionId: opened.session.id };
  }

  async function joined(publicCode: string, nickname: string) {
    const result = await participantJoin.join(publicCode, nickname);
    if (!result.ok) throw new Error(result.code);
    return result;
  }

  it('join stores the participant and only the credential hash, accepted by the resolver', async () => {
    const room = await openRoom();
    const ana = await joined(room.publicCode, 'Zoë');

    const [participant] = await database.db
      .select()
      .from(participants)
      .where(eq(participants.id, ana.participantId));
    expect(participant).toMatchObject({
      roomSessionId: room.sessionId,
      nickname: 'Zoë',
      normalizedNickname: 'zoe',
      status: 'JOINING',
    });
    const [credential] = await database.db
      .select()
      .from(participantSessions)
      .where(eq(participantSessions.participantId, ana.participantId));
    expect(credential?.tokenHash).toBe(hashToken(ana.credential));
    expect(JSON.stringify(credential)).not.toContain(ana.credential);

    expect(await resolver.resolve(ana.credential)).toMatchObject({
      ok: true,
      identity: {
        clientType: 'CONTROLLER',
        roomSessionId: room.sessionId,
        room: {
          publicCode: room.publicCode,
          status: 'OPEN',
          sessionSequenceNumber: 1,
        },
        participant: { participantId: ana.participantId, nickname: 'Zoë' },
      },
    });
  });

  it('ROOM_NOT_FOUND, ROOM_NOT_OPEN and reused archived room code', async () => {
    expect(await participantJoin.join('ZZZZZZ', 'Ana')).toMatchObject({ code: 'ROOM_NOT_FOUND' });
    const draft = await createRoom();
    expect(await participantJoin.join(draft.publicCode, 'Ana')).toMatchObject({
      code: 'ROOM_NOT_OPEN',
    });

    await lifecycle.archive(admin, draft.id);
    expect(await participantJoin.join(draft.publicCode, 'Ana')).toMatchObject({
      code: 'ROOM_NOT_FOUND',
    });
    const reused = await createRoom(100, draft.publicCode);
    const opened = await lifecycle.open(admin, reused.id);
    if (!opened.ok) throw new Error(opened.code);
    expect(await joined(draft.publicCode, 'Ana')).toMatchObject({
      roomSessionId: opened.session.id,
    });
  });

  it('concurrent joins with the same nickname get distinct suffixes', async () => {
    const room = await openRoom();
    const results = await Promise.all(
      Array.from({ length: 6 }, () => participantJoin.join(room.publicCode, 'Bia')),
    );
    const names = results.map((r) => (r.ok ? r.nickname : r.code)).sort();
    expect(names).toEqual(['Bia', 'Bia 2', 'Bia 3', 'Bia 4', 'Bia 5', 'Bia 6']);
  });

  it('concurrent joins for the last seat: only one gets in and the limit does not overflow', async () => {
    const room = await openRoom(3);
    const results = await Promise.all(
      ['Ana', 'Bia', 'Caio', 'Davi', 'Eva', 'Fabi', 'Gil', 'Hugo'].map((name) =>
        participantJoin.join(room.publicCode, name),
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(3);
    expect(results.filter((r) => !r.ok)).toEqual(
      Array.from({ length: 5 }, () => ({ ok: false, code: 'ROOM_FULL' })),
    );
    const stored = await database.db
      .select()
      .from(participants)
      .where(eq(participants.roomSessionId, room.sessionId));
    expect(stored).toHaveLength(3);
  });

  it.each(['restart', 'close'] as const)(
    'concurrent joins with %s do not interleave: nothing alive stays in the closed session',
    async (action) => {
      const room = await openRoom();
      const names = ['Ana', 'Bia', 'Caio', 'Davi', 'Eva', 'Fabi', 'Gil', 'Hugo'];
      const change = async (): Promise<string | undefined> => {
        if (action === 'close') {
          const closed = await lifecycle.close(admin, room.id);
          if (!closed.ok) throw new Error(closed.code);
          return undefined;
        }
        const restarted = await lifecycle.restart(admin, room.id);
        if (!restarted.ok) throw new Error(restarted.code);
        return restarted.session.id;
      };
      const [current, ...joins] = await Promise.all([
        change(),
        ...names.map((name) => participantJoin.join(room.publicCode, name)),
      ]);

      // ADR-0012: closing or restarting deletes the old session's participants with their credentials.
      const old = await database.db
        .select()
        .from(participantSessions)
        .where(eq(participantSessions.roomSessionId, room.sessionId));
      expect(old).toEqual([]);
      for (const result of joins) {
        if (result.ok) {
          // A join that landed in the old session was deleted with it; otherwise it is in the current one.
          if (result.roomSessionId !== current) {
            expect(await resolver.resolve(result.credential)).toEqual({
              ok: false,
              code: 'UNAUTHENTICATED',
            });
          }
        } else {
          expect(result.code).toBe('ROOM_NOT_OPEN');
        }
      }
    },
  );

  it('explicit exit deletes the participant and its credential, frees the seat and the nickname (ADR-0012)', async () => {
    const room = await openRoom(1);
    const ana = await joined(room.publicCode, 'Ana');
    expect(await participantJoin.join(room.publicCode, 'Bia')).toMatchObject({ code: 'ROOM_FULL' });

    await connectAndLeave(room.sessionId, ana.participantId);
    expect(await statusOf(ana.participantId)).toBeUndefined();
    const credentials = await database.db
      .select()
      .from(participantSessions)
      .where(eq(participantSessions.participantId, ana.participantId));
    expect(credentials).toEqual([]);
    expect(await resolver.resolve(ana.credential)).toEqual({ ok: false, code: 'UNAUTHENTICATED' });
    expect((await joined(room.publicCode, 'Ana')).nickname).toBe('Ana');
  });

  it('presence follows the state machine: CONNECTED only from JOINING or DISCONNECTED', async () => {
    const room = await openRoom();
    const ana = await joined(room.publicCode, 'Ana');
    const ids = {
      roomSessionId: room.sessionId,
      participantId: ana.participantId,
      at: new Date(),
    };

    // The store is conditional: outside the given origins nothing changes and the credential stays alive.
    expect(
      await presenceStore.transition({ ...ids, from: ['CONNECTED'], to: 'DISCONNECTED' }),
    ).toBe(false);
    expect(await statusOf(ana.participantId)).toEqual({ status: 'JOINING' });
    expect(await resolver.resolve(ana.credential)).toMatchObject({ ok: true });

    presence.record({ ...ids, action: 'connect' });
    await presence.settled();
    expect(await statusOf(ana.participantId)).toEqual({ status: 'CONNECTED' });
    // A second connection (LiveRoom recreated) changes nothing.
    expect(
      await presenceStore.transition({
        ...ids,
        from: ['JOINING', 'DISCONNECTED'],
        to: 'CONNECTED',
      }),
    ).toBe(false);
    expect(await resolver.resolve(ana.credential)).toMatchObject({ ok: true });
  });

  it('exit recorded without CONNECTED (earlier failure) still deletes the participant and its credential', async () => {
    const room = await openRoom();
    const ana = await joined(room.publicCode, 'Ana');
    presence.record({
      roomSessionId: room.sessionId,
      participantId: ana.participantId,
      action: 'leave',
      at: new Date(),
    });
    await presence.settled();
    expect(await statusOf(ana.participantId)).toBeUndefined();
    expect(await resolver.resolve(ana.credential)).toEqual({ ok: false, code: 'UNAUTHENTICATED' });
  });

  it('drop records DISCONNECTED and last_seen_at; expiry deletes the participant and frees the seat (ADR-0012)', async () => {
    const room = await openRoom(1);
    const ana = await joined(room.publicCode, 'Ana');
    const ids = { roomSessionId: room.sessionId, participantId: ana.participantId };
    const disconnectedAt = new Date(Date.now() - 1_000);
    presence.record({ ...ids, action: 'connect', at: new Date(Date.now() - 2_000) });
    presence.record({ ...ids, action: 'disconnect', at: disconnectedAt });
    await presence.settled();
    expect(await lastSeenOf(ana.participantId)).toEqual({
      status: 'DISCONNECTED',
      lastSeenAt: disconnectedAt,
    });
    // Dentro da janela: a credencial vale e a vaga continua ocupada.
    expect(await resolver.resolve(ana.credential)).toMatchObject({ ok: true });
    expect(await participantJoin.join(room.publicCode, 'Bia')).toMatchObject({ code: 'ROOM_FULL' });

    presence.record({ ...ids, action: 'expire', at: new Date() });
    await presence.settled();
    expect(await lastSeenOf(ana.participantId)).toBeUndefined();
    const credentials = await database.db
      .select()
      .from(participantSessions)
      .where(eq(participantSessions.participantId, ana.participantId));
    expect(credentials).toEqual([]);
    expect(await resolver.resolve(ana.credential)).toEqual({ ok: false, code: 'UNAUTHENTICATED' });
    expect((await joined(room.publicCode, 'Bia')).nickname).toBe('Bia');
  });

  it('DISCONNECTED beyond the window without a recorded expiry (restart): rejected, without a seat and deleted by the next join (ADR-0012)', async () => {
    const room = await openRoom(1);
    const ana = await joined(room.publicCode, 'Ana');
    const ids = { roomSessionId: room.sessionId, participantId: ana.participantId };
    presence.record({ ...ids, action: 'connect', at: new Date(Date.now() - 70_000) });
    presence.record({ ...ids, action: 'disconnect', at: new Date(Date.now() - 60_000) });
    await presence.settled();

    expect(await resolver.resolve(ana.credential)).toEqual({ ok: false, code: 'SESSION_EXPIRED' });
    expect((await joined(room.publicCode, 'Bia')).nickname).toBe('Bia');
    expect(await statusOf(ana.participantId)).toBeUndefined();
  });

  it('exit with a session of another room does not affect the participant', async () => {
    const room = await openRoom();
    const other = await openRoom();
    const ana = await joined(room.publicCode, 'Ana');
    await connectAndLeave(other.sessionId, ana.participantId);
    expect(await statusOf(ana.participantId)).toMatchObject({ status: 'JOINING' });
    expect(await resolver.resolve(ana.credential)).toMatchObject({ ok: true });
  });

  it.each(['close', 'restart'] as const)(
    '%s deletes the participants and revokes the Display credentials of the session in the same transaction',
    async (action) => {
      const room = await openRoom();
      const ana = await joined(room.publicCode, 'Ana');
      await lifecycle[action](admin, room.id);

      expect(await statusOf(ana.participantId)).toBeUndefined();
      const credentials = await database.db
        .select()
        .from(participantSessions)
        .where(eq(participantSessions.participantId, ana.participantId));
      expect(credentials).toEqual([]);
      const display = await database.db
        .select()
        .from(displayCredentials)
        .where(eq(displayCredentials.roomSessionId, room.sessionId));
      expect(display.every((d) => d.revokedAt instanceof Date)).toBe(true);
      expect(await resolver.resolve(ana.credential)).toEqual({
        ok: false,
        code: 'UNAUTHENTICATED',
      });
    },
  );

  it('restart resets the seat count and the nicknames', async () => {
    const room = await openRoom(1);
    await joined(room.publicCode, 'Ana');
    await lifecycle.restart(admin, room.id);
    expect((await joined(room.publicCode, 'Ana')).nickname).toBe('Ana');
  });

  describe('database constraints', () => {
    async function insertParticipant(roomSessionId: RoomSessionId, key: string) {
      const id = uuidv7() as ParticipantId;
      await database.db
        .insert(participants)
        .values({ id, roomSessionId, nickname: key, normalizedNickname: key });
      return id;
    }

    it('normalized_nickname is unique per session, but may repeat across sessions', async () => {
      const room = await openRoom();
      const other = await openRoom();
      await insertParticipant(room.sessionId, 'ana');
      await expect(insertParticipant(room.sessionId, 'ana')).rejects.toThrow();
      await expect(insertParticipant(other.sessionId, 'ana')).resolves.toBeDefined();
    });

    it('token_hash unique, one live credential per participant and binding to the session', async () => {
      const room = await openRoom();
      const other = await openRoom();
      const participantId = await insertParticipant(room.sessionId, 'bia');
      const tokenHash = hashToken(`dup-${uuidv7()}`);
      const credential = (hash: string, roomSessionId: RoomSessionId = room.sessionId) => ({
        id: uuidv7(),
        participantId,
        roomSessionId,
        tokenHash: hash,
      });
      await database.db.insert(participantSessions).values(credential(tokenHash));

      // token_hash repetido
      await expect(
        database.db.insert(participantSessions).values(credential(tokenHash)),
      ).rejects.toThrow();
      // segunda credencial viva
      await expect(
        database.db.insert(participantSessions).values(credential(hashToken(uuidv7()))),
      ).rejects.toThrow();
      // credential pointing to a session other than the participant's (composite FK)
      await database.db
        .update(participantSessions)
        .set({ revokedAt: new Date() })
        .where(eq(participantSessions.participantId, participantId));
      await expect(
        database.db
          .insert(participantSessions)
          .values(credential(hashToken(uuidv7()), other.sessionId)),
      ).rejects.toThrow();
    });

    it('a status outside the state machine, including the old LEFT and EXPIRED, is rejected', async () => {
      const room = await openRoom();
      const base = { roomSessionId: room.sessionId, nickname: 'Caio' };
      await expect(
        database.db
          .insert(participants)
          .values({ ...base, id: uuidv7(), normalizedNickname: 'c1', status: 'ONLINE' }),
      ).rejects.toThrow();
      await expect(
        database.db
          .insert(participants)
          .values({ ...base, id: uuidv7(), normalizedNickname: 'c2', status: 'LEFT' }),
      ).rejects.toThrow();
      await expect(
        database.db
          .insert(participants)
          .values({ ...base, id: uuidv7(), normalizedNickname: 'c3', status: 'EXPIRED' }),
      ).rejects.toThrow();
    });
  });
});
