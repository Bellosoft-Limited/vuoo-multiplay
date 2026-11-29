import { CLOSE_CODES, PROTOCOL_VERSION, type Locale } from '@vuoo/contracts';
import type { RealtimeSocket, RealtimeSocketHandlers } from '@vuoo/realtime-client';
import { describe, expect, it } from 'vitest';

import { createControllerSession, reduceRoomStatus } from './controller-session.js';

// The Controller session connects the realtime connection to the experience client and keeps the
// connection status and the room state.

const CREDENTIAL = 'controller-credential-0123456789abcdef';
const SESSION = '0b6b2f4e-5c1d-4a8e-9f3a-2d7c6b5a4e31';
const ANA = '7f1e2d3c-4b5a-4c6d-8e9f-0a1b2c3d4e5f';

class FakeSocket implements RealtimeSocket {
  sent: { type: string; payload: unknown }[] = [];
  closedWith: number | undefined;
  constructor(readonly handlers: RealtimeSocketHandlers) {}

  send(data: string): void {
    const parsed = JSON.parse(data) as { type: string; payload: unknown };
    this.sent.push({ type: parsed.type, payload: parsed.payload });
  }
  close(code?: number): void {
    this.closedWith = code;
  }
  receive(type: string, payload: object, sequence?: number): void {
    this.handlers.message(
      JSON.stringify({
        protocolVersion: PROTOCOL_VERSION,
        messageId: crypto.randomUUID(),
        serverTime: new Date().toISOString(),
        type,
        payload,
        ...(sequence === undefined ? {} : { roomSessionId: SESSION, sequence }),
      }),
    );
  }
  accept(resumed = false): void {
    this.receive('connection.accepted', {
      clientType: 'CONTROLLER',
      resumed,
      participant: { participantId: ANA, nickname: 'Ana' },
    });
  }
  snapshot(sequence: number, status = 'OPEN', locale: string | null = 'pt-BR'): void {
    this.receive(
      'room.snapshot',
      {
        room: { status, ...(locale ? { locale } : {}) },
        self: { participantId: ANA, nickname: 'Ana', presence: 'CONNECTED' },
        experience: null,
      },
      sequence,
    );
  }
}

function setup(locale?: Locale) {
  const sockets: FakeSocket[] = [];
  const session = createControllerSession({
    url: 'wss://exemplo.test/realtime',
    credential: CREDENTIAL,
    ...(locale ? { locale } : {}),
    random: () => 1,
    createSocket: (_url, handlers) => {
      const socket = new FakeSocket(handlers);
      sockets.push(socket);
      return socket;
    },
  });
  const last = (): FakeSocket => {
    const socket = sockets.at(-1);
    if (!socket) throw new Error('no socket');
    return socket;
  };
  const open = () => {
    session.start();
    last().handlers.open();
    return last();
  };
  return { session, sockets, last, open };
}

describe('createControllerSession', () => {
  it('authenticates with the credential in the payload, never in the URL, and starts connecting', () => {
    const { session, open } = setup();
    expect(session.getState()).toEqual({
      connection: { status: 'connecting' },
      roomStatus: null,
      locale: null,
    });
    const socket = open();
    expect(socket.sent).toEqual([
      { type: 'connection.authenticate', payload: { credential: CREDENTIAL } },
    ]);
  });

  it('keeps the room state and the own participant entry from the snapshot; only that one appears', () => {
    const { session, open } = setup();
    const socket = open();
    socket.accept();
    expect(session.getState().connection).toEqual({ status: 'connected' });
    expect(session.getState().roomStatus).toBeNull();
    socket.snapshot(4);
    expect(session.getState().roomStatus).toBe('OPEN');
    expect(session.client.getSnapshot().participants).toEqual([
      { participantId: ANA, nickname: 'Ana', presence: 'CONNECTED' },
    ]);
    socket.receive('room.status.changed', { status: 'CLOSED' }, 5);
    expect(session.getState().roomStatus).toBe('CLOSED');
  });

  it('room locale: from the join response before the first snapshot, then from every snapshot (ADR-0011)', () => {
    const { session, open } = setup('pt-BR');
    expect(session.getState().locale).toBe('pt-BR');
    expect(session.client.locale).toBe('pt-BR');
    const socket = open();
    socket.accept();
    socket.snapshot(1, 'OPEN', 'en-GB');
    expect(session.getState().locale).toBe('en-GB');
    expect(session.client.locale).toBe('en-GB');
    // A snapshot without the field (older server) keeps what the shell already knew.
    socket.snapshot(2, 'OPEN', null);
    expect(session.getState().locale).toBe('en-GB');
  });

  it('without a locale from the join response the shell has none until the first snapshot', () => {
    const { session, open } = setup();
    expect(session.getState().locale).toBeNull();
    const socket = open();
    socket.accept();
    socket.snapshot(1);
    expect(session.getState().locale).toBe('pt-BR');
  });

  it('the Controller sees gaps in the sequence and accepts them; a repeated sequence requests a snapshot', () => {
    const { session, open } = setup();
    const socket = open();
    socket.accept();
    socket.snapshot(10);
    socket.sent.length = 0;
    socket.receive('room.status.changed', { status: 'CLOSED' }, 15);
    expect(session.getState().roomStatus).toBe('CLOSED');
    expect(socket.sent).toEqual([]);

    socket.receive('room.status.changed', { status: 'OPEN' }, 15);
    expect(session.getState().roomStatus).toBe('CLOSED');
    expect(socket.sent).toEqual([{ type: 'room.snapshot.request', payload: {} }]);
  });

  it('network drop: shows the notice, keeps the state and reconnects; resume tries right away', () => {
    const { session, sockets, last, open } = setup();
    const first = open();
    first.accept();
    first.snapshot(5);
    first.handlers.close(1006);
    expect(session.getState().connection).toEqual({ status: 'reconnecting' });
    expect(session.getState().roomStatus).toBe('OPEN');
    expect(session.client.getSnapshot().connection).toBe('reconnecting');
    expect(session.client.getSnapshot().participants).toHaveLength(1);
    expect(sockets).toHaveLength(1);

    // Back in the foreground: does not wait for the backoff and stays marked as reconnecting.
    session.resume();
    expect(sockets).toHaveLength(2);
    expect(session.getState().connection).toEqual({ status: 'reconnecting' });

    last().handlers.open();
    last().accept(true);
    last().snapshot(1);
    expect(session.getState().connection).toEqual({ status: 'connected' });
    expect(session.client.getSnapshot().connection).toBe('connected');
  });

  it('a new connection restarts the sequence: the smaller snapshot counts as the base', () => {
    const { session, last, open } = setup();
    const first = open();
    first.accept();
    first.snapshot(50);
    first.handlers.close(1006);
    session.resume();
    last().handlers.open();
    last().accept(true);
    last().snapshot(2);
    last().receive('room.status.changed', { status: 'CLOSED' }, 3);
    expect(session.getState().roomStatus).toBe('CLOSED');
  });

  it('room closed: ends without reconnecting, with the reason', () => {
    const { session, sockets, open } = setup();
    const socket = open();
    socket.accept();
    socket.snapshot(1);
    socket.receive('room.closed', { reason: 'closed' }, 2);
    socket.handlers.close(CLOSE_CODES.ROOM_CLOSED);
    expect(session.getState().connection).toEqual({
      status: 'ended',
      end: { reason: 'room-closed', roomClosed: 'closed' },
    });
    session.resume();
    expect(sockets).toHaveLength(1);
  });

  it('session expired: ends with the server code', () => {
    const { session, open } = setup();
    const socket = open();
    socket.receive('connection.rejected', { code: 'SESSION_EXPIRED', message: 'x' });
    socket.handlers.close(CLOSE_CODES.UNAUTHENTICATED);
    expect(session.getState().connection).toEqual({
      status: 'ended',
      end: { reason: 'rejected', code: 'SESSION_EXPIRED' },
    });
  });

  it('notifies subscribers and stops after cancelling; stop closes the connection', () => {
    const { session, open } = setup();
    let calls = 0;
    const unsubscribe = session.subscribe(() => {
      calls += 1;
    });
    const socket = open();
    socket.accept();
    expect(calls).toBeGreaterThan(0);
    const before = calls;
    unsubscribe();
    socket.snapshot(1);
    expect(calls).toBe(before);
    session.stop();
    expect(socket.closedWith).toBe(1000);
  });
});

describe('reduceRoomStatus', () => {
  const message = (type: string, payload: object) =>
    ({
      protocolVersion: PROTOCOL_VERSION,
      messageId: crypto.randomUUID(),
      serverTime: new Date().toISOString(),
      roomSessionId: SESSION,
      sequence: 1,
      type,
      payload,
    }) as never;

  it('only the snapshot and state changes alter the room state', () => {
    expect(reduceRoomStatus('OPEN', message('room.participant.joined', {}))).toBe('OPEN');
    expect(reduceRoomStatus(null, message('room.status.changed', { status: 'CLOSED' }))).toBe(
      'CLOSED',
    );
  });
});
