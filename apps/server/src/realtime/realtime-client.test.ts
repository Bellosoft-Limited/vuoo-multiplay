import {
  createRealtimeConnection,
  type RealtimeConnectionState,
  type RealtimeSocketFactory,
} from '@vuoo/realtime-client';
import type { ServerMessage } from '@vuoo/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';

import { describeWithBackends, type RealtimeHarness } from './integration-support.js';
import { rawToString } from './gateway.js';

// The shared realtime client (packages/realtime-client) against the real server:
// reconnects on its own with backoff and jitter after a drop, and stops when the room is closed.

/** `ws` socket (Node.js) in place of the browser's `WebSocket`; the address is the current server's. */
function nodeSocket(h: RealtimeHarness): RealtimeSocketFactory {
  return (_url, handlers) => {
    const socket = new WebSocket(h.server.url);
    socket.on('open', () => {
      handlers.open();
    });
    socket.on('message', (data, isBinary) => {
      handlers.message(isBinary ? null : rawToString(data));
    });
    socket.on('close', (code) => {
      handlers.close(code);
    });
    socket.on('error', () => {
      // `close` vem em seguida.
    });
    return socket;
  };
}

describeWithBackends('realtime client with reconnection', (h) => {
  const connections: { stop(): void }[] = [];
  afterEach(() => {
    for (const connection of connections.splice(0)) connection.stop();
  });

  function client(credential: string) {
    const messages: ServerMessage[] = [];
    const states: RealtimeConnectionState[] = [];
    const connection = createRealtimeConnection({
      url: 'ws://unused/realtime',
      credential,
      createSocket: nodeSocket(h),
      backoff: { initialDelayMs: 20, maxDelayMs: 200 },
      onMessage: (message) => messages.push(message),
      onStateChange: (state) => states.push(state),
    });
    connections.push(connection);
    connection.start();
    return { connection, messages, states };
  }

  describe('', () => {
    it('server restarted: the client returns on its own, as the same participant, with snapshot', async () => {
      const cookie = await h.administrator();
      const room = await h.openRoom(cookie);
      const ana = await h.join(room.publicCode, 'Ana');
      const { connection, messages, states } = client(ana.credential);
      await expect.poll(() => connection.state).toEqual({ status: 'connected', resumed: false });

      await h.restartWith(h.assembled.resolver);
      await expect.poll(() => connection.state).toEqual({ status: 'connected', resumed: true });

      const reconnecting = states.filter((s) => s.status === 'reconnecting');
      expect(reconnecting.length).toBeGreaterThan(0);
      for (const state of reconnecting) {
        expect(state.delayMs).toBeGreaterThanOrEqual(20);
        expect(state.delayMs).toBeLessThanOrEqual(200);
      }
      await expect.poll(() => messages.filter((m) => m.type === 'room.snapshot').length).toBe(2);
      const snapshot = messages.findLast((m) => m.type === 'room.snapshot');
      expect(snapshot?.type === 'room.snapshot' && snapshot.payload.self).toMatchObject({
        participantId: ana.participantId,
        presence: 'CONNECTED',
      });
      await expect.poll(() => h.participantStatus(ana.participantId)).toBe('CONNECTED');
    });

    it('room closed: the client receives room.closed and does not try again', async () => {
      const cookie = await h.administrator();
      const room = await h.openRoom(cookie);
      const ana = await h.join(room.publicCode, 'Ana');
      const { connection, states } = client(ana.credential);
      await expect.poll(() => connection.state.status).toBe('connected');

      expect((await h.adminPost(cookie, `/${room.roomId}/close`)).statusCode).toBe(200);
      await expect
        .poll(() => connection.state)
        .toEqual({
          status: 'ended',
          end: { reason: 'room-closed', roomClosed: 'closed' },
        });
      expect(states.some((s) => s.status === 'reconnecting')).toBe(false);
    });

    it('deleted participant: the refusal of its credential ends the attempts', async () => {
      const cookie = await h.administrator();
      const room = await h.openRoom(cookie);
      const ana = await h.join(room.publicCode, 'Ana');
      const first = client(ana.credential);
      await expect.poll(() => first.connection.state.status).toBe('connected');
      expect(first.connection.send('controller.leave', {})).toEqual(expect.any(String));
      await expect
        .poll(() => first.connection.state)
        .toEqual({
          status: 'ended',
          end: { reason: 'left' },
        });

      const again = client(ana.credential);
      await expect
        .poll(() => again.connection.state)
        .toEqual({
          status: 'ended',
          end: { reason: 'rejected', code: 'UNAUTHENTICATED' },
        });
      expect(again.states.filter((s) => s.status === 'connecting')).toHaveLength(1);
    });
  });
});
