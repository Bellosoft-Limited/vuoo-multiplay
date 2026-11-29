import { randomUUID } from 'node:crypto';

import { CLOSE_CODES } from '@vuoo/contracts';
import { describe, expect, it } from 'vitest';

import { ADMIN_SESSION_COOKIE } from '../http/session-cookie.js';
import { ADMIN_TTL_MS, describeWithBackends } from './integration-support.js';

// Realtime authentication per client type with real credentials, issued by the HTTP routes
// (ADR-0004). The same suite runs in memory and in PostgreSQL.

describeWithBackends('realtime authentication', (h) => {
  const {
    administrator,
    adminPost,
    openRoom,
    join,
    adminCredential,
    authenticate,
    connect,
    fullRoom,
  } = h;

  describe('escopos distintos por tipo de cliente', () => {
    it('Display, Controller and Admin receive accepted and then snapshot, each with its own type', async () => {
      const { room, ana, display, controller, admin } = await fullRoom();

      for (const [client, clientType] of [
        [display, 'DISPLAY'],
        [controller, 'CONTROLLER'],
        [admin, 'HOST'],
      ] as const) {
        expect(client.types().slice(0, 2)).toEqual(['connection.accepted', 'room.snapshot']);
        expect(client.first('connection.accepted').payload.clientType).toBe(clientType);
        expect(client.first('room.snapshot').roomSessionId).toBe(room.sessionId);
      }
      expect(controller.first('connection.accepted').payload.participant?.participantId).toBe(
        ana.participantId,
      );
      // Name and limit of the room go to the Display and the Admin, never to the Controller.
      expect(display.first('room.snapshot').payload.room).toMatchObject({ name: 'Test room' });
      expect(controller.first('room.snapshot').payload.room).toEqual({
        status: 'OPEN',
        locale: 'pt-BR',
      });
      expect(controller.first('room.snapshot').payload).not.toHaveProperty('participants');
      expect(admin.first('room.snapshot').payload.participants).toHaveLength(1);
      expect(admin.first('connection.accepted').payload).not.toHaveProperty('participant');
    });

    it('cross permissions: each type only sends the commands of its scope', async () => {
      const { display, controller, admin } = await fullRoom();
      const data = { command: 'typeshot.game.start', data: {} };

      const expectations = [
        [display, 'host.command', 'FORBIDDEN'],
        [controller, 'host.command', 'FORBIDDEN'],
        [display, 'controller.command', 'FORBIDDEN'],
        [admin, 'controller.command', 'FORBIDDEN'],
        [display, 'controller.leave', 'FORBIDDEN'],
        [admin, 'controller.leave', 'FORBIDDEN'],
        // In its own scope the command passes authorization (the experience comes in).
        [admin, 'host.command', 'EXPERIENCE_NOT_READY'],
        [controller, 'controller.command', 'EXPERIENCE_NOT_READY'],
      ] as const;
      for (const [client, type, code] of expectations) {
        const messageId =
          type === 'controller.leave' ? client.send(type, {}) : client.send(type, data);
        const error = await client.next(
          'protocol.error',
          (m) => m.payload.correlationId === messageId,
        );
        expect(error.payload.code, type).toBe(code);
      }
      // No denied attempt dropped the participant.
      controller.send('room.snapshot.request', {});
      const snapshot = await controller.next('room.snapshot');
      expect(snapshot.payload.self?.presence).toBe('CONNECTED');
    });

    it('the Display credential does not become ADMIN or CONTROLLER', async () => {
      const cookie = await administrator();
      const room = await openRoom(cookie);
      const display = await connect(room.displayCredential);
      expect(display.first('connection.accepted').payload).toEqual({
        clientType: 'DISPLAY',
        resumed: false,
      });
    });

    it('the Admin credential is single use', async () => {
      const cookie = await administrator();
      const room = await openRoom(cookie);
      const credential = await adminCredential(cookie, room.roomId);
      await connect(credential);

      const reused = await authenticate(credential);
      expect((await reused.next('connection.rejected')).payload.code).toBe('UNAUTHENTICATED');
      expect((await reused.closed).code).toBe(CLOSE_CODES.UNAUTHENTICATED);
    });

    it('an expired Admin credential is refused', async () => {
      const cookie = await administrator();
      const room = await openRoom(cookie);
      const credential = await adminCredential(cookie, room.roomId);
      h.setClockOffset(ADMIN_TTL_MS);

      const expired = await authenticate(credential);
      expect((await expired.next('connection.rejected')).payload.code).toBe('UNAUTHENTICATED');
    });

    it('an unknown credential gets the uniform refusal, without echoing the token', async () => {
      const client = await authenticate('credential-nobody-issued-0000');
      const rejected = await client.next('connection.rejected');
      expect(rejected.payload.code).toBe('UNAUTHENTICATED');
      expect(JSON.stringify(client.received)).not.toContain('credential-nobody');
    });
  });

  describe('room and session defined by the server', () => {
    it('the Admin credential for room A does not open room B, nor receive its events', async () => {
      const cookie = await administrator();
      const roomA = await openRoom(cookie);
      const roomB = await openRoom(cookie);
      const admin = await connect(await adminCredential(cookie, roomA.roomId));
      expect(admin.first('room.snapshot').roomSessionId).toBe(roomA.sessionId);

      const displayB = await connect(roomB.displayCredential);
      const bia = await join(roomB.publicCode, 'Bia');
      await connect(bia.credential);
      await displayB.next('room.participant.joined');
      const ana = await join(roomA.publicCode, 'Ana');
      await connect(ana.credential);
      await admin.next('room.participant.joined');

      expect(JSON.stringify(admin.received)).not.toContain(bia.participantId);
      expect(JSON.stringify(admin.received)).not.toContain(roomB.sessionId);
      expect(JSON.stringify(displayB.received)).not.toContain(ana.participantId);
    });

    it('administrator B does not get a credential for room A: 404, the same as a nonexistent room', async () => {
      const cookieA = await administrator();
      const cookieB = await administrator();
      const room = await openRoom(cookieA);

      const foreign = await adminPost(cookieB, `/${room.roomId}/realtime-credential`);
      const missing = await adminPost(cookieB, `/${randomUUID()}/realtime-credential`);
      const malformed = await adminPost(cookieB, '/nao-e-uuid/realtime-credential');
      for (const response of [foreign, missing, malformed]) {
        expect(response.statusCode).toBe(404);
        expect(response.json()).toMatchObject({ code: 'ROOM_NOT_FOUND' });
      }
    });

    it('room without an active session: 409 ROOM_NOT_OPEN', async () => {
      const cookie = await administrator();
      const room = await openRoom(cookie);
      await adminPost(cookie, `/${room.roomId}/close`);
      const response = await adminPost(cookie, `/${room.roomId}/realtime-credential`);
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ code: 'ROOM_NOT_OPEN' });
    });

    it('after a restart, the credentials of the previous session are refused (QA-I04)', async () => {
      const cookie = await administrator();
      const room = await openRoom(cookie);
      const ana = await join(room.publicCode, 'Ana');
      const unusedAdmin = await adminCredential(cookie, room.roomId);
      expect((await adminPost(cookie, `/${room.roomId}/restart`)).statusCode).toBe(200);

      const controller = await authenticate(ana.credential);
      // The participants went with the session (ADR-0012): their credential is unknown; the Display's is revoked.
      expect((await controller.next('connection.rejected')).payload.code).toBe('UNAUTHENTICATED');
      const display = await authenticate(room.displayCredential);
      expect((await display.next('connection.rejected')).payload.code).toBe('SESSION_EXPIRED');
      const admin = await authenticate(unusedAdmin);
      expect((await admin.next('connection.rejected')).payload.code).toBe('UNAUTHENTICATED');
    });

    it.each([
      ['close', 'closed'],
      ['restart', 'restarted'],
    ] as const)(
      '%s over HTTP drops the open connections of the session and invalidates the credentials',
      async (action, reason) => {
        const { cookie, room, ana, display, controller, admin } = await fullRoom();
        const unusedAdmin = await adminCredential(cookie, room.roomId);
        expect((await adminPost(cookie, `/${room.roomId}/${action}`)).statusCode).toBe(200);

        for (const client of [display, controller, admin]) {
          expect((await client.next('room.closed')).payload).toEqual({ reason });
          expect((await client.closed).code).toBe(CLOSE_CODES.ROOM_CLOSED);
        }
        // No credential of the ended session opens a connection again.
        for (const [credential, code] of [
          [ana.credential, 'UNAUTHENTICATED'],
          [room.displayCredential, 'SESSION_EXPIRED'],
        ] as const) {
          const retry = await authenticate(credential);
          expect((await retry.next('connection.rejected')).payload.code).toBe(code);
        }
        const retryAdmin = await authenticate(unusedAdmin);
        expect((await retryAdmin.next('connection.rejected')).payload.code).toBe('UNAUTHENTICATED');
      },
    );

    it('session open for 24 h expires: room.closed expired, room CLOSED and credentials refused', async () => {
      const { cookie, room, ana, display, controller, admin } = await fullRoom();
      const other = await openRoom(cookie);
      await h.backdateSession(room.sessionId, new Date(Date.now() - 24 * 60 * 60 * 1000));

      const { expired } = await h.assembled.deps.roomLifecycle.expireSessions();

      expect(expired).toContain(room.sessionId);
      expect(expired).not.toContain(other.sessionId);
      for (const client of [display, controller, admin]) {
        expect((await client.next('room.closed')).payload).toEqual({ reason: 'expired' });
        expect((await client.closed).code).toBe(CLOSE_CODES.ROOM_CLOSED);
      }
      const summary = await h.server.app.inject({
        method: 'GET',
        url: `/api/v1/admin/rooms/${room.roomId}`,
        cookies: { [ADMIN_SESSION_COOKIE]: cookie },
      });
      expect(summary.json()).toMatchObject({ status: 'CLOSED' });
      for (const [credential, code] of [
        [ana.credential, 'UNAUTHENTICATED'],
        [room.displayCredential, 'SESSION_EXPIRED'],
      ] as const) {
        const retry = await authenticate(credential);
        expect((await retry.next('connection.rejected')).payload.code).toBe(code);
      }
      // The other room, open now, keeps accepting connections.
      const otherDisplay = await connect(other.displayCredential);
      expect(otherDisplay.first('connection.accepted').payload.clientType).toBe('DISPLAY');
    });

    it('roomSessionId sent by the client is refused with INVALID_MESSAGE (QA-I03)', async () => {
      const cookie = await administrator();
      const room = await openRoom(cookie);
      const other = await openRoom(cookie);

      const handshake = await h.server.open();
      handshake.sendRaw(
        JSON.stringify({
          protocolVersion: 1,
          messageId: randomUUID(),
          type: 'connection.authenticate',
          payload: { credential: room.displayCredential, roomSessionId: other.sessionId },
        }),
      );
      expect((await handshake.next('connection.rejected')).payload.code).toBe('INVALID_MESSAGE');
      expect((await handshake.closed).code).toBe(CLOSE_CODES.INVALID_HANDSHAKE);

      const display = await connect(room.displayCredential);
      const messageId = randomUUID();
      display.sendRaw(
        JSON.stringify({
          protocolVersion: 1,
          messageId,
          type: 'room.snapshot.request',
          payload: { roomSessionId: other.sessionId },
        }),
      );
      const error = await display.next('protocol.error');
      expect(error.payload).toMatchObject({ code: 'INVALID_MESSAGE', correlationId: messageId });
      expect(display.received.filter((m) => m.type === 'room.snapshot')).toHaveLength(1);
    });
  });

  describe('commands only after the snapshot', () => {
    it.each(['DISPLAY', 'CONTROLLER', 'HOST'] as const)(
      '%s: a command sent before the response receives UNAUTHENTICATED and is not processed',
      async (clientType) => {
        const cookie = await administrator();
        const room = await openRoom(cookie);
        const ana = await join(room.publicCode, 'Ana');
        const credential = {
          DISPLAY: room.displayCredential,
          CONTROLLER: ana.credential,
          HOST: await adminCredential(cookie, room.roomId),
        }[clientType];

        // Holds the credential resolution until the early command is refused.
        let release = () => {};
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        const real = h.assembled.resolver;
        await h.restartWith({ resolve: (token) => gate.then(() => real.resolve(token)) });

        const client = await h.server.open();
        client.send('connection.authenticate', { credential });
        const early = client.send('controller.leave', {});
        const refused = await client.next('protocol.error');
        expect(refused.payload).toMatchObject({ code: 'UNAUTHENTICATED', correlationId: early });
        release();

        await client.next('room.snapshot');
        expect(client.types()).toEqual(['protocol.error', 'connection.accepted', 'room.snapshot']);
        // After the snapshot the commands proceed normally; the early one had no effect.
        client.send('room.snapshot.request', {});
        const snapshot = await client.next('room.snapshot');
        if (clientType === 'CONTROLLER') expect(snapshot.payload.self?.presence).toBe('CONNECTED');
        expect(client.received.some((m) => m.type === 'command.ack')).toBe(false);
      },
    );
  });
});
