import type { UserId, RoomId, RoomSessionId } from '@vuoo/domain';
import { beforeEach, describe, expect, it } from 'vitest';

import { createDisplayCredentialResolver } from '../realtime/display-credentials.js';
import { hashToken } from '../security/tokens.js';
import { createRoomLifecycle, type RoomLifecycle } from './room-lifecycle.js';
import { fakeClock, sequentialId } from './test-support.js';
import { InMemoryRoomLifecycleStore } from './test-support-room-lifecycle.js';
import { InMemoryRoomRepository, newRoom } from './test-support-rooms.js';

const ADMIN = '019a0000-0000-7000-8000-0000000000a1' as UserId;
const OTHER_ADMIN = '019a0000-0000-7000-8000-0000000000b1' as UserId;
const ROOM = '019a0000-0000-7000-8000-00000000c001' as RoomId;

let rooms: InMemoryRoomRepository;
let store: InMemoryRoomLifecycleStore;
let clock: ReturnType<typeof fakeClock>;
let lifecycle: RoomLifecycle;

beforeEach(async () => {
  rooms = new InMemoryRoomRepository();
  store = new InMemoryRoomLifecycleStore(rooms);
  clock = fakeClock();
  lifecycle = createRoomLifecycle({ store, generateId: sequentialId, now: clock.now });
  await rooms.insertRoom(newRoom({ id: ROOM, createdBy: ADMIN }));
});

async function open() {
  const result = await lifecycle.open(ADMIN, ROOM);
  if (!result.ok) throw new Error(`open falhou: ${result.code}`);
  return result;
}

/** The Display credential of a session, issued as the pairing exchange does. */
async function pair(sessionId: RoomSessionId) {
  const result = await lifecycle.issueDisplayCredential(ADMIN, ROOM, sessionId);
  if (!result.ok) throw new Error(`pairing failed: ${result.code}`);
  return result.displayCredential;
}

/** Opens the room and pairs a Display with its session. */
async function openPaired() {
  const result = await open();
  return { ...result, displayCredential: await pair(result.session.id) };
}

const resolver = () => createDisplayCredentialResolver(store);

/** Full context that the Display resolver reads together with the credential. */
function roomContext(sessionSequenceNumber: number) {
  const room = rooms.rooms.get(ROOM);
  return {
    roomId: ROOM,
    name: room?.name,
    status: 'OPEN',
    publicCode: room?.publicCode,
    locale: room?.locale,
    maxParticipants: room?.maxParticipants,
    sessionSequenceNumber,
  };
}

describe('open room', () => {
  it('moves the room to OPEN and creates active session 1, without any Display credential yet', async () => {
    const result = await open();

    expect(result.room.status).toBe('OPEN');
    expect(result.session).toMatchObject({ sequenceNumber: 1, status: 'ACTIVE' });
    expect(result.session.openedAt).toEqual(clock.now());
    expect(rooms.rooms.get(ROOM)?.status).toBe('OPEN');
    expect(store.sessionsOf(ROOM)).toHaveLength(1);
    // The Display credential only exists once a pairing code is redeemed (ADR-0008).
    expect(store.displayCredentials.size).toBe(0);
  });

  it('stores only the hash of the Display credential', async () => {
    const { displayCredential } = await openPaired();
    expect(store.displayCredentials.has(displayCredential)).toBe(false);
    expect(store.displayCredentials.has(hashToken(displayCredential))).toBe(true);
  });

  it('the credential authenticates as DISPLAY in the open session, never in another', async () => {
    const { displayCredential, session } = await openPaired();
    expect(await resolver().resolve(displayCredential)).toEqual({
      ok: true,
      identity: { clientType: 'DISPLAY', roomSessionId: session.id, room: roomContext(1) },
    });
    expect(await resolver().resolve('credencial-inventada')).toEqual({
      ok: false,
      code: 'UNAUTHENTICATED',
    });
  });

  it('rejects opening a room that is already open, without creating another session', async () => {
    await open();
    expect(await lifecycle.open(ADMIN, ROOM)).toEqual({
      ok: false,
      code: 'INVALID_STATE_TRANSITION',
    });
    expect(store.sessionsOf(ROOM)).toHaveLength(1);
  });

  it('another administrator room is ROOM_NOT_FOUND and changes nothing (ADR-0003)', async () => {
    expect(await lifecycle.open(OTHER_ADMIN, ROOM)).toEqual({ ok: false, code: 'ROOM_NOT_FOUND' });
    expect(rooms.rooms.get(ROOM)?.status).toBe('DRAFT');
    expect(store.sessions.size).toBe(0);
  });

  it('concurrent openings of the same room result in a single session', async () => {
    const results = await Promise.all([lifecycle.open(ADMIN, ROOM), lifecycle.open(ADMIN, ROOM)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, code: 'INVALID_STATE_TRANSITION' }]);
    expect(store.sessionsOf(ROOM)).toHaveLength(1);
  });
});

describe('close room', () => {
  it('closes the session, revokes the Display credential and closes the room', async () => {
    const { displayCredential } = await openPaired();
    clock.advance(60_000);

    const result = await lifecycle.close(ADMIN, ROOM);

    expect(result).toMatchObject({ ok: true, room: { status: 'CLOSED' } });
    const [session] = store.sessionsOf(ROOM);
    expect(session).toMatchObject({ status: 'CLOSED', closedAt: clock.now() });
    expect(await resolver().resolve(displayCredential)).toEqual({
      ok: false,
      code: 'SESSION_EXPIRED',
    });
  });

  it('reopening creates the next session; the closed one does not come back (docs/domain-model.md §6)', async () => {
    await open();
    await lifecycle.close(ADMIN, ROOM);
    const reopened = await open();

    expect(reopened.session.sequenceNumber).toBe(2);
    expect(store.sessionsOf(ROOM).map((s) => s.status)).toEqual(['CLOSED', 'ACTIVE']);
  });

  it('notifies each closed session with the reason, after commit', async () => {
    const ended: [string, string][] = [];
    lifecycle = createRoomLifecycle({
      store,
      generateId: sequentialId,
      now: clock.now,
      onSessionEnded: (roomSessionId, reason) => ended.push([roomSessionId, reason]),
    });
    const first = await open();
    const restarted = await lifecycle.restart(ADMIN, ROOM);
    if (!restarted.ok) throw new Error(restarted.code);
    await lifecycle.close(ADMIN, ROOM);

    expect(ended).toEqual([
      [first.session.id, 'restarted'],
      [restarted.session.id, 'closed'],
    ]);
  });

  it('rejects closing a room in DRAFT', async () => {
    expect(await lifecycle.close(ADMIN, ROOM)).toEqual({
      ok: false,
      code: 'INVALID_STATE_TRANSITION',
    });
  });
});

describe('restart room', () => {
  it('closes the current session and opens the next, keeping the room OPEN', async () => {
    const first = await openPaired();
    const result = await lifecycle.restart(ADMIN, ROOM);
    if (!result.ok) throw new Error(result.code);
    const restartedCredential = await pair(result.session.id);

    expect(result.room.status).toBe('OPEN');
    expect(result.session.sequenceNumber).toBe(2);
    expect(store.sessionsOf(ROOM).map((s) => s.status)).toEqual(['CLOSED', 'ACTIVE']);
    expect(await resolver().resolve(first.displayCredential)).toMatchObject({
      ok: false,
      code: 'SESSION_EXPIRED',
    });
    expect(await resolver().resolve(restartedCredential)).toEqual({
      ok: true,
      identity: { clientType: 'DISPLAY', roomSessionId: result.session.id, room: roomContext(2) },
    });
  });

  it('rejects restarting a room that is not open', async () => {
    expect(await lifecycle.restart(ADMIN, ROOM)).toEqual({
      ok: false,
      code: 'INVALID_STATE_TRANSITION',
    });
  });

  it('a failure midway undoes everything: the previous session stays active and the credential stays valid', async () => {
    const first = await openPaired();
    let calls = 0;
    const failing = createRoomLifecycle({
      store,
      // Failure generating the id of the new session, after the previous one has already been closed.
      generateId: () => {
        calls++;
        throw new Error('simulated failure');
      },
      now: clock.now,
    });

    await expect(failing.restart(ADMIN, ROOM)).rejects.toThrow('simulated failure');

    expect(calls).toBe(1);
    expect(rooms.rooms.get(ROOM)?.status).toBe('OPEN');
    expect(store.sessionsOf(ROOM).map((s) => s.status)).toEqual(['ACTIVE']);
    expect(await resolver().resolve(first.displayCredential)).toMatchObject({ ok: true });
  });
});

describe('expire sessions open for 24 h (ADR-0006)', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const OTHER_ROOM = '019a0000-0000-7000-8000-00000000c002' as RoomId;
  let ended: [string, string][];

  beforeEach(() => {
    ended = [];
    lifecycle = createRoomLifecycle({
      store,
      generateId: sequentialId,
      now: clock.now,
      onSessionEnded: (roomSessionId, reason) => ended.push([roomSessionId, reason]),
    });
  });

  it('does not close before 24 h', async () => {
    await open();
    clock.advance(DAY - 1);

    expect(await lifecycle.expireSessions()).toEqual({ expired: [], failures: [] });
    expect(rooms.rooms.get(ROOM)?.status).toBe('OPEN');
    expect(ended).toEqual([]);
  });

  it('at 24 h, closes like a close: room CLOSED, credentials revoked, expired notice', async () => {
    const { session, displayCredential } = await openPaired();
    clock.advance(DAY);

    expect(await lifecycle.expireSessions()).toEqual({ expired: [session.id], failures: [] });

    expect(rooms.rooms.get(ROOM)?.status).toBe('CLOSED');
    expect(store.sessionsOf(ROOM)[0]).toMatchObject({ status: 'CLOSED', closedAt: clock.now() });
    expect(await resolver().resolve(displayCredential)).toEqual({
      ok: false,
      code: 'SESSION_EXPIRED',
    });
    expect(ended).toEqual([[session.id, 'expired']]);
    // Running again finds nothing; the room can be reopened with a new session.
    expect(await lifecycle.expireSessions()).toEqual({ expired: [], failures: [] });
    expect((await open()).session.sequenceNumber).toBe(2);
  });

  it('counts from the current session: restarting gives another 24 h', async () => {
    await open();
    clock.advance(DAY - 1000);
    const restarted = await lifecycle.restart(ADMIN, ROOM);
    if (!restarted.ok) throw new Error(restarted.code);
    clock.advance(2000);

    expect((await lifecycle.expireSessions()).expired).toEqual([]);
    clock.advance(DAY);
    expect((await lifecycle.expireSessions()).expired).toEqual([restarted.session.id]);
  });

  it('respeita outro prazo configurado', async () => {
    lifecycle = createRoomLifecycle({
      store,
      generateId: sequentialId,
      now: clock.now,
      sessionMaxAgeMs: 1000,
    });
    const { session } = await open();
    clock.advance(1000);
    expect((await lifecycle.expireSessions()).expired).toEqual([session.id]);
  });

  it('expires rooms of different administrators, only the expired ones', async () => {
    await rooms.insertRoom(
      newRoom({ id: OTHER_ROOM, createdBy: OTHER_ADMIN, publicCode: 'ZZZZZ2' }),
    );
    const first = await open();
    clock.advance(DAY / 2);
    const other = await lifecycle.open(OTHER_ADMIN, OTHER_ROOM);
    if (!other.ok) throw new Error(other.code);
    clock.advance(DAY / 2);

    expect((await lifecycle.expireSessions()).expired).toEqual([first.session.id]);
    expect(rooms.rooms.get(OTHER_ROOM)?.status).toBe('OPEN');
    clock.advance(DAY / 2);
    expect((await lifecycle.expireSessions()).expired).toEqual([other.session.id]);
  });

  it('rechecks with the room locked: a room closed between the lookup and the lock does not change', async () => {
    await open();
    clock.advance(DAY);
    const find = store.findExpiredSessionCandidates.bind(store);
    store.findExpiredSessionCandidates = async (cutoff) => {
      const candidates = await find(cutoff);
      await lifecycle.close(ADMIN, ROOM);
      return candidates;
    };

    expect(await lifecycle.expireSessions()).toEqual({ expired: [], failures: [] });
    expect(ended.map(([, reason]) => reason)).toEqual(['closed']);
  });

  it('a failure in one room does not prevent the others and undoes only its own', async () => {
    await rooms.insertRoom(
      newRoom({ id: OTHER_ROOM, createdBy: OTHER_ADMIN, publicCode: 'ZZZZZ2' }),
    );
    await open();
    const other = await lifecycle.open(OTHER_ADMIN, OTHER_ROOM);
    if (!other.ok) throw new Error(other.code);
    clock.advance(DAY);
    const transaction = store.inRoomTransaction.bind(store);
    store.inRoomTransaction = (administratorId, roomId, work) =>
      roomId === ROOM
        ? transaction(administratorId, roomId, async (unit) => {
            await work(unit);
            throw new Error('simulated failure');
          })
        : transaction(administratorId, roomId, work);

    const result = await lifecycle.expireSessions();

    expect(result.expired).toEqual([other.session.id]);
    expect(result.failures).toHaveLength(1);
    expect(rooms.rooms.get(ROOM)?.status).toBe('OPEN');
    expect(store.sessionsOf(ROOM).map((s) => s.status)).toEqual(['ACTIVE']);
    expect(ended).toEqual([[other.session.id, 'expired']]);
  });
});

describe('archive room', () => {
  it('archives a closed room and rejects archiving an open room', async () => {
    await open();
    expect(await lifecycle.archive(ADMIN, ROOM)).toEqual({
      ok: false,
      code: 'INVALID_STATE_TRANSITION',
    });
    await lifecycle.close(ADMIN, ROOM);
    expect(await lifecycle.archive(ADMIN, ROOM)).toMatchObject({
      ok: true,
      room: { status: 'ARCHIVED' },
    });
  });
});

describe('Display credential for a paired screen', () => {
  it('revokes the previous one and issues another for the same session', async () => {
    const first = await openPaired();
    const second = await pair(first.session.id);

    expect(second).not.toBe(first.displayCredential);
    expect(await resolver().resolve(first.displayCredential)).toMatchObject({
      code: 'SESSION_EXPIRED',
    });
    expect(await resolver().resolve(second)).toMatchObject({ ok: true });
  });

  it('refuses a session that is not the open one (the code belonged to an earlier session)', async () => {
    const first = await open();
    const restarted = await lifecycle.restart(ADMIN, ROOM);
    if (!restarted.ok) throw new Error(restarted.code);

    expect(await lifecycle.issueDisplayCredential(ADMIN, ROOM, first.session.id)).toEqual({
      ok: false,
      code: 'ROOM_NOT_OPEN',
    });
    expect(store.displayCredentials.size).toBe(0);
  });

  it('rejects with ROOM_NOT_OPEN when the room is not open', async () => {
    const { session } = await open();
    await lifecycle.close(ADMIN, ROOM);
    expect(await lifecycle.issueDisplayCredential(ADMIN, ROOM, session.id)).toEqual({
      ok: false,
      code: 'ROOM_NOT_OPEN',
    });
  });

  it('another administrator room is ROOM_NOT_FOUND', async () => {
    const { session } = await open();
    expect(await lifecycle.issueDisplayCredential(OTHER_ADMIN, ROOM, session.id)).toEqual({
      ok: false,
      code: 'ROOM_NOT_FOUND',
    });
    expect(store.displayCredentials.size).toBe(0);
  });
});

describe('open room limit (ADR-0006)', () => {
  const room = (n: number) => `019a0000-0000-7000-8000-00000000d00${String(n)}` as RoomId;

  it('reopening a closed room is refused while the owner already has the limit of open rooms', async () => {
    const limited = createRoomLifecycle({
      store,
      generateId: sequentialId,
      now: clock.now,
      maxOpenRooms: 2,
    });
    expect((await limited.open(ADMIN, ROOM)).ok).toBe(true);
    expect((await limited.close(ADMIN, ROOM)).ok).toBe(true);
    for (const n of [1, 2]) {
      await rooms.insertRoom(
        newRoom({ id: room(n), createdBy: ADMIN, publicCode: `DDD23${String(n)}` }),
      );
      expect((await limited.open(ADMIN, room(n))).ok).toBe(true);
    }
    expect(await limited.open(ADMIN, ROOM)).toEqual({ ok: false, code: 'OPEN_ROOM_LIMIT_REACHED' });
    expect(rooms.rooms.get(ROOM)?.status).toBe('CLOSED');

    // Closing another room frees its place.
    expect((await limited.close(ADMIN, room(1))).ok).toBe(true);
    expect((await limited.open(ADMIN, ROOM)).ok).toBe(true);
  });

  it("does not count another user's rooms, and opening a draft does not check again", async () => {
    const limited = createRoomLifecycle({
      store,
      generateId: sequentialId,
      now: clock.now,
      maxOpenRooms: 1,
    });
    await rooms.insertRoom(newRoom({ id: room(3), createdBy: OTHER_ADMIN, publicCode: 'DDD239' }));
    expect((await limited.open(OTHER_ADMIN, room(3))).ok).toBe(true);
    // The draft already holds its place (it was counted at creation).
    expect((await limited.open(ADMIN, ROOM)).ok).toBe(true);
  });
});
