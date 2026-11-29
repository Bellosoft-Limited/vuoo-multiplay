import { CLOSE_CODES } from '@vuoo/contracts';
import type { UserId, RoomId } from '@vuoo/domain';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { inMemoryRooms, pairDisplay } from '../application/test-support.js';
import { newRoom } from '../application/test-support-rooms.js';
import { createCompositeCredentialResolver } from './composite-resolver.js';
import { createDisplayCredentialResolver } from './display-credentials.js';
import { createParticipantCredentialResolver } from './participant-credentials.js';
import { createPresenceRecorder } from './presence-recorder.js';
import { startTestServer, type TestServer } from './test-support.js';

// End-to-end participant credential: issued on joining, accepted as CONTROLLER of the
// right session and refused after leaving, ending or restarting (ADR-0004).

const ADMIN = '019a0000-0000-7000-8000-0000000000a1' as UserId;
const ROOM = '019a0000-0000-7000-8000-00000000c001' as RoomId;
const OTHER_ROOM = '019a0000-0000-7000-8000-00000000c002' as RoomId;

let rooms: ReturnType<typeof inMemoryRooms>;
let server: TestServer;

beforeEach(async () => {
  rooms = inMemoryRooms();
  await rooms.repository.insertRoom(newRoom({ id: ROOM, createdBy: ADMIN, publicCode: 'CCC234' }));
  await rooms.repository.insertRoom(
    newRoom({ id: OTHER_ROOM, createdBy: ADMIN, publicCode: 'DDD234' }),
  );
  server = await startTestServer(
    {},
    createCompositeCredentialResolver(
      createParticipantCredentialResolver(rooms.participants),
      createDisplayCredentialResolver(rooms.store),
    ),
    {
      presence: createPresenceRecorder({
        store: rooms.participants,
        logger: { error: () => {}, warn: () => {} },
      }),
    },
  );
});

afterEach(() => server.stop());

async function openRoom(roomId = ROOM) {
  const result = await rooms.roomLifecycle.open(ADMIN, roomId);
  if (!result.ok) throw new Error(result.code);
  return { ...result, displayCredential: await pairDisplay(rooms.displayPairing, ADMIN, roomId) };
}

async function joinRoom(nickname: string, code = 'CCC234') {
  const result = await rooms.participantJoin.join(code, nickname);
  if (!result.ok) throw new Error(result.code);
  return result;
}

async function connect(credential: string) {
  const client = await server.open();
  client.send('connection.authenticate', { credential });
  return client;
}

async function connectDisplay(credential: string) {
  const client = await connect(credential);
  await client.next('room.snapshot');
  return client;
}

describe('participant in realtime with a join credential', () => {
  it('authenticates as CONTROLLER of the participant and the Display sees the entry', async () => {
    const { displayCredential } = await openRoom();
    const display = await connectDisplay(displayCredential);
    const ana = await joinRoom('Ana');

    const controller = await connect(ana.credential);
    const accepted = await controller.next('connection.accepted');
    expect(accepted.payload).toMatchObject({
      clientType: 'CONTROLLER',
      resumed: false,
      participant: { participantId: ana.participantId, nickname: 'Ana' },
    });
    await controller.next('room.snapshot');
    const joined = await display.next('room.participant.joined');
    expect(JSON.stringify(joined.payload)).toContain(ana.participantId);
  });

  it('each credential stays in its room: events of another room do not arrive', async () => {
    const { displayCredential } = await openRoom();
    await openRoom(OTHER_ROOM);
    const display = await connectDisplay(displayCredential);
    const outsider = await joinRoom('Bia', 'DDD234');

    const controller = await connect(outsider.credential);
    await controller.next('room.snapshot');
    const ana = await joinRoom('Ana');
    await (await connect(ana.credential)).next('room.snapshot');
    await display.next('room.participant.joined');
    expect(JSON.stringify(display.received)).not.toContain(outsider.participantId);
  });

  it.each(['close', 'restart'] as const)(
    'credential of the previous session is refused after %s',
    async (action) => {
      await openRoom();
      const ana = await joinRoom('Ana');
      await rooms.roomLifecycle[action](ADMIN, ROOM);

      const client = await connect(ana.credential);
      // The session's participants were deleted with it (ADR-0012): the credential is unknown.
      expect((await client.next('connection.rejected')).payload.code).toBe('UNAUTHENTICATED');
      expect((await client.closed).code).toBe(CLOSE_CODES.UNAUTHENTICATED);
    },
  );

  it('after the explicit exit the participant and its credential are deleted and do not come back, even with a new LiveRoom', async () => {
    await openRoom();
    const ana = await joinRoom('Ana');
    const controller = await connect(ana.credential);
    await controller.next('room.snapshot');
    controller.send('controller.leave', {});
    expect((await controller.closed).code).toBe(CLOSE_CODES.LEFT);

    // Persistence happens outside the room queue; waits for the record without a fixed sleep.
    await expect.poll(() => rooms.participants.participantsOf(ana.roomSessionId)).toEqual([]);
    const resolver = createParticipantCredentialResolver(rooms.participants);
    expect(await resolver.resolve(ana.credential)).toEqual({
      ok: false,
      code: 'UNAUTHENTICATED',
    });
  });
});

describe('explicit exit with the recording still pending', () => {
  it('reconnecting before the deletion reaches the database does not revive the participant', async () => {
    // Store whose deletion gets stuck: the room, without Display or Admin, is idle right away.
    let releaseLeave = () => {};
    const leaveGate = new Promise<void>((resolve) => {
      releaseLeave = resolve;
    });
    await server.stop();
    server = await startTestServer({}, createParticipantCredentialResolver(rooms.participants), {
      presence: createPresenceRecorder({
        store: {
          transition: (change) => rooms.participants.transition(change),
          async remove(change) {
            await leaveGate;
            return rooms.participants.remove(change);
          },
        },
        logger: { error: () => {}, warn: () => {} },
      }),
    });
    await openRoom();
    const ana = await joinRoom('Ana');
    const controller = await connect(ana.credential);
    await controller.next('room.snapshot');
    controller.send('controller.leave', {});
    expect((await controller.closed).code).toBe(CLOSE_CODES.LEFT);

    const again = await connect(ana.credential);
    expect((await again.next('connection.rejected')).payload.code).toBe('SESSION_EXPIRED');
    expect(again.types()).not.toContain('connection.accepted');

    releaseLeave();
    await expect.poll(() => rooms.participants.participantsOf(ana.roomSessionId)).toEqual([]);
    await expect.poll(() => server.gateway.roomCount).toBe(0);
    const late = await connect(ana.credential);
    expect((await late.next('connection.rejected')).payload.code).toBe('UNAUTHENTICATED');
  });
});

describe('participant on multiple devices', () => {
  it('a second connection with the same credential replaces the first, without a duplicate entry', async () => {
    const { displayCredential } = await openRoom();
    const display = await connectDisplay(displayCredential);
    const ana = await joinRoom('Ana');

    const phone = await connect(ana.credential);
    await phone.next('room.snapshot');
    await display.next('room.participant.joined');

    const tablet = await connect(ana.credential);
    const accepted = await tablet.next('connection.accepted');
    expect(accepted.payload).toMatchObject({ resumed: true });
    await tablet.next('room.snapshot');
    expect((await phone.closed).code).toBe(CLOSE_CODES.REPLACED);

    display.send('room.snapshot.request', {});
    const snapshot = await display.next('room.snapshot');
    const occurrences = JSON.stringify(snapshot.payload).split(ana.participantId).length - 1;
    expect(occurrences).toBe(1);
    expect(display.received.filter((m) => m.type === 'room.participant.joined')).toHaveLength(1);
  });
});
