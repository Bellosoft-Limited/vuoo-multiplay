import type { UserId, RoomId } from '@vuoo/domain';
import { beforeEach, describe, expect, it } from 'vitest';

import { inMemoryRooms } from '../application/test-support.js';
import { newRoom } from '../application/test-support-rooms.js';
import { createAdminCredentialResolver } from './admin-credentials.js';

const ADMIN_A = '019a0000-0000-7000-8000-0000000000a1' as UserId;
const ADMIN_B = '019a0000-0000-7000-8000-0000000000b1' as UserId;
const ROOM = '019a0000-0000-7000-8000-00000000e001' as RoomId;

let rooms: ReturnType<typeof inMemoryRooms>;
let resolver: ReturnType<typeof createAdminCredentialResolver>;

beforeEach(async () => {
  rooms = inMemoryRooms();
  await rooms.repository.insertRoom(
    newRoom({ id: ROOM, createdBy: ADMIN_A, publicCode: 'EEE234' }),
  );
  resolver = createAdminCredentialResolver({
    store: rooms.adminCredentialStore,
    lookup: rooms.store,
  });
});

async function openAndIssue() {
  const opened = await rooms.roomLifecycle.open(ADMIN_A, ROOM);
  if (!opened.ok) throw new Error(opened.code);
  const issued = await rooms.adminRealtimeCredentials.issue(ADMIN_A, ROOM);
  if (!issued.ok) throw new Error(issued.code);
  return { session: opened.session, credential: issued.credential };
}

describe('Admin credential in realtime', () => {
  it('resolves as HOST of the owner, with the session and context read from the server', async () => {
    const { session, credential } = await openAndIssue();
    expect(await resolver.resolve(credential)).toEqual({
      ok: true,
      identity: {
        clientType: 'HOST',
        roomSessionId: session.id,
        hostUserId: ADMIN_A,
        room: {
          roomId: ROOM,
          name: 'Test room',
          status: 'OPEN',
          publicCode: 'EEE234',
          locale: 'en-GB',
          maxParticipants: 100,
          sessionSequenceNumber: 1,
        },
      },
    });
  });

  it('does not issue for a room without an active session, of another administrator, or nonexistent', async () => {
    expect(await rooms.adminRealtimeCredentials.issue(ADMIN_A, ROOM)).toEqual({
      ok: false,
      code: 'ROOM_NOT_OPEN',
    });
    await rooms.roomLifecycle.open(ADMIN_A, ROOM);
    expect(await rooms.adminRealtimeCredentials.issue(ADMIN_B, ROOM)).toEqual({
      ok: false,
      code: 'ROOM_NOT_FOUND',
    });
    const missing = '019a0000-0000-7000-8000-00000000e999' as RoomId;
    expect(await rooms.adminRealtimeCredentials.issue(ADMIN_A, missing)).toEqual({
      ok: false,
      code: 'ROOM_NOT_FOUND',
    });
  });

  it('is single use', async () => {
    const { credential } = await openAndIssue();
    expect(await resolver.resolve(credential)).toMatchObject({ ok: true });
    expect(await resolver.resolve(credential)).toEqual({ ok: false, code: 'UNAUTHENTICATED' });
  });

  it('a database failure returns the credential: a new attempt with it is accepted (docs/realtime-protocol.md §6.4)', async () => {
    const { credential } = await openAndIssue();
    let failures = 1;
    const flaky = createAdminCredentialResolver({
      store: rooms.adminCredentialStore,
      lookup: {
        findRoomWithActiveSession: (administratorId, roomId) => {
          if (failures-- > 0) return Promise.reject(new Error('database down'));
          return rooms.store.findRoomWithActiveSession(administratorId, roomId);
        },
      },
    });
    await expect(flaky.resolve(credential)).rejects.toThrow('database down');
    expect(await flaky.resolve(credential)).toMatchObject({ ok: true });
    expect(await flaky.resolve(credential)).toEqual({ ok: false, code: 'UNAUTHENTICATED' });
  });

  it('simultaneous authentications with the same credential: only one is accepted', async () => {
    const { credential } = await openAndIssue();
    const results = await Promise.all([resolver.resolve(credential), resolver.resolve(credential)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });

  it.each(['close', 'restart'] as const)(
    'credential not yet used is revoked when the room is %s',
    async (action) => {
      const { credential } = await openAndIssue();
      await rooms.roomLifecycle[action](ADMIN_A, ROOM);
      expect(rooms.adminCredentialStore.size).toBe(0);
      expect(await resolver.resolve(credential)).toEqual({ ok: false, code: 'UNAUTHENTICATED' });
    },
  );

  it('revalidates in the database: a session closed without going through the store becomes SESSION_EXPIRED', async () => {
    const { credential } = await openAndIssue();
    // Closes directly in the room store, without the onSessionEnded notice.
    await rooms.store.inRoomTransaction(ADMIN_A, ROOM, async (unit) => {
      const session = await unit.unfinishedSession();
      if (session) await unit.closeSession(session.id, new Date());
    });
    expect(rooms.adminCredentialStore.size).toBe(1);
    expect(await resolver.resolve(credential)).toEqual({ ok: false, code: 'SESSION_EXPIRED' });
  });

  it('revalidates the owner: if the room no longer belongs to the administrator, the credential is refused', async () => {
    const { credential } = await openAndIssue();
    const room = rooms.repository.rooms.get(ROOM);
    if (room) room.createdBy = ADMIN_B;
    expect(await resolver.resolve(credential)).toEqual({ ok: false, code: 'UNAUTHENTICATED' });
  });
});
