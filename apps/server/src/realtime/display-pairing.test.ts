import { CLOSE_CODES } from '@vuoo/contracts';
import { expect, it } from 'vitest';

import { describeWithBackends } from './integration-support.js';

// Display pairing with real HTTP and WebSocket (ADR-0008): the code the owner reads out is exchanged by the
// big screen for the credential it connects with. The same suite runs in memory and in PostgreSQL.

describeWithBackends('Display pairing over HTTP and realtime', (h) => {
  const { adminPost, administrator, authenticate, connect, openRoom, pairDisplay } = h;

  it('the paired screen connects as DISPLAY of the room session and receives its snapshot', async () => {
    const cookie = await administrator();
    const room = await openRoom(cookie);

    const display = await connect(room.displayCredential);

    expect(display.first('connection.accepted').payload).toMatchObject({ clientType: 'DISPLAY' });
    expect(JSON.stringify(display.first('room.snapshot').payload)).toContain('Test room');
  });

  it('pairing another screen replaces the first: its credential is refused when it reconnects', async () => {
    const cookie = await administrator();
    const room = await openRoom(cookie);
    const second = await pairDisplay(cookie, room.roomId);

    const stale = await authenticate(room.displayCredential);
    expect((await stale.next('connection.rejected')).payload.code).toBe('SESSION_EXPIRED');
    expect((await stale.closed).code).toBe(CLOSE_CODES.UNAUTHENTICATED);
    expect((await connect(second)).first('connection.accepted').payload).toMatchObject({
      clientType: 'DISPLAY',
    });
  });

  it('a code issued before the room was restarted pairs nothing', async () => {
    const cookie = await administrator();
    const room = await openRoom(cookie);
    const issued = await adminPost(cookie, `/${room.roomId}/pairing-code`);
    const { code } = issued.json<{ code: string }>();
    expect((await adminPost(cookie, `/${room.roomId}/restart`)).statusCode).toBe(200);

    const response = await h.server.app.inject({
      method: 'POST',
      url: '/api/v1/display/pair',
      payload: { code },
    });
    expect(response.statusCode).toBe(410);
    expect(response.json()).toMatchObject({ code: 'PAIRING_CODE_EXPIRED' });
  });

  it("another owner's room never yields a code", async () => {
    const owner = await administrator();
    const stranger = await administrator();
    const room = await openRoom(owner);

    const response = await adminPost(stranger, `/${room.roomId}/pairing-code`);
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: 'ROOM_NOT_FOUND' });
  });
});
