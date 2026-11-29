import { CLOSE_CODES } from '@vuoo/contracts';
import type { UserId, RoomId } from '@vuoo/domain';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { inMemoryRooms, pairDisplay } from '../application/test-support.js';
import { newRoom } from '../application/test-support-rooms.js';
import { createDisplayCredentialResolver } from './display-credentials.js';
import { startTestServer, type TestServer } from './test-support.js';

// End-to-end Display credential: issued by the pairing exchange, accepted by the gateway as
// DISPLAY of the right session, refused after ending (docs/realtime-protocol.md §6.2).

const ADMIN = '019a0000-0000-7000-8000-0000000000a1' as UserId;
const ROOM = '019a0000-0000-7000-8000-00000000d001' as RoomId;

let rooms: ReturnType<typeof inMemoryRooms>;
let server: TestServer;

beforeEach(async () => {
  rooms = inMemoryRooms();
  await rooms.repository.insertRoom(newRoom({ id: ROOM, createdBy: ADMIN }));
  server = await startTestServer({}, createDisplayCredentialResolver(rooms.store));
});

afterEach(() => server.stop());

async function openRoom() {
  const result = await rooms.roomLifecycle.open(ADMIN, ROOM);
  if (!result.ok) throw new Error(result.code);
  return { ...result, displayCredential: await pairDisplay(rooms.displayPairing, ADMIN, ROOM) };
}

describe('Display in realtime with a credential issued by the room', () => {
  it('authenticates as DISPLAY in the open session and receives the snapshot', async () => {
    const { displayCredential, session } = await openRoom();
    const client = await server.open();
    client.send('connection.authenticate', { credential: displayCredential });

    const accepted = await client.next('connection.accepted');
    expect(accepted.payload.clientType).toBe('DISPLAY');
    await client.next('room.snapshot');
    expect(JSON.stringify(client.received)).toContain(session.id);
  });

  it('sends no commands: the Display is read-only', async () => {
    const { displayCredential } = await openRoom();
    const client = await server.open();
    client.send('connection.authenticate', { credential: displayCredential });
    await client.next('room.snapshot');

    client.send('controller.command', { command: 'typeshot.game.start', data: {} });
    expect((await client.next('protocol.error')).payload.code).toBe('FORBIDDEN');
  });

  it('a credential of the ended session is refused with SESSION_EXPIRED', async () => {
    const { displayCredential } = await openRoom();
    await rooms.roomLifecycle.close(ADMIN, ROOM);

    const client = await server.open();
    client.send('connection.authenticate', { credential: displayCredential });
    expect((await client.next('connection.rejected')).payload.code).toBe('SESSION_EXPIRED');
    expect((await client.closed).code).toBe(CLOSE_CODES.UNAUTHENTICATED);
  });
});
