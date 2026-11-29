import { CLOSE_CODES, PROTOCOL_VERSION } from '@vuoo/contracts';
import type { RealtimeSocket, RealtimeSocketHandlers } from '@vuoo/realtime-client';
import { describe, expect, it } from 'vitest';

import { createDisplaySession, reduceRoom, type DisplayRoomInfo } from './display-session.js';

// The Display session connects the realtime connection to the experience client and keeps the room.

const CREDENTIAL = 'display-credential-0123456789abcdef';
const SESSION = '0b6b2f4e-5c1d-4a8e-9f3a-2d7c6b5a4e31';
const ANA = '7f1e2d3c-4b5a-4c6d-8e9f-0a1b2c3d4e5f';
const BIA = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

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
  accept(): void {
    this.receive('connection.accepted', { clientType: 'DISPLAY', resumed: false });
  }
  snapshot(
    sequence: number,
    room: object = {
      status: 'OPEN',
      locale: 'pt-BR',
      name: 'Estande',
      maxParticipants: 30,
      publicCode: 'ABC234',
    },
  ) {
    this.receive(
      'room.snapshot',
      {
        room,
        participants: [{ participantId: ANA, nickname: 'Ana', presence: 'CONNECTED' }],
        experience: null,
      },
      sequence,
    );
  }
  joined(sequence: number, participantId = BIA, nickname = 'Bia'): void {
    this.receive(
      'room.participant.joined',
      { participant: { participantId, nickname, presence: 'CONNECTED' } },
      sequence,
    );
  }
}

function setup() {
  const sockets: FakeSocket[] = [];
  const session = createDisplaySession({
    url: 'wss://exemplo.test/realtime',
    credential: CREDENTIAL,
    random: () => 0,
    createSocket: (_url, handlers) => {
      const socket = new FakeSocket(handlers);
      sockets.push(socket);
      return socket;
    },
  });
  const open = () => {
    session.start();
    const socket = sockets[sockets.length - 1];
    if (!socket) throw new Error('no socket');
    socket.handlers.open();
    return socket;
  };
  return { session, sockets, open };
}

describe('createDisplaySession', () => {
  it('authenticates with the credential in the payload, never in the URL, and starts connecting', () => {
    const { session, open } = setup();
    expect(session.getState().connection).toEqual({ status: 'connecting' });
    const socket = open();
    expect(socket.sent).toEqual([
      { type: 'connection.authenticate', payload: { credential: CREDENTIAL } },
    ]);
  });

  it('keeps the room name, state and limit and the participants from the snapshot', () => {
    const { session, open } = setup();
    const socket = open();
    socket.accept();
    expect(session.getState().connection).toEqual({ status: 'connected' });
    socket.snapshot(5);
    expect(session.getState().room).toEqual({
      status: 'OPEN',
      locale: 'pt-BR',
      name: 'Estande',
      maxParticipants: 30,
      publicCode: 'ABC234',
    });
    expect(session.client.getSnapshot().participants).toEqual([
      { participantId: ANA, nickname: 'Ana', presence: 'CONNECTED' },
    ]);
  });

  it('a snapshot without name, limit or locale (older server) does not break the screen', () => {
    const { session, open } = setup();
    const socket = open();
    socket.accept();
    socket.snapshot(1, { status: 'OPEN' });
    expect(session.getState().room).toEqual({
      status: 'OPEN',
      locale: null,
      name: null,
      maxParticipants: null,
      publicCode: null,
    });
  });

  it('applies a participant joining and a room state change in real time', () => {
    const { session, open } = setup();
    const socket = open();
    socket.accept();
    socket.snapshot(5);
    socket.joined(6);
    expect(session.client.getSnapshot().participants.map((p) => p.nickname)).toEqual([
      'Ana',
      'Bia',
    ]);
    socket.receive('room.status.changed', { status: 'CLOSED' }, 7);
    expect(session.getState().room).toMatchObject({ status: 'CLOSED', name: 'Estande' });
  });

  it('notifies subscribers on every change and stops after cancelling', () => {
    const { session, open } = setup();
    let calls = 0;
    const unsubscribe = session.subscribe(() => {
      calls += 1;
    });
    const socket = open();
    socket.accept();
    socket.snapshot(1);
    expect(calls).toBeGreaterThan(0);
    const before = calls;
    unsubscribe();
    socket.joined(2);
    expect(calls).toBe(before);
  });

  it('repeated or lower sequence: discards the event and requests a snapshot, only once (ADR-0002)', () => {
    const { session, open } = setup();
    const socket = open();
    socket.accept();
    socket.snapshot(10);
    socket.sent.length = 0;
    socket.joined(10);
    socket.joined(9, '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f', 'Caio');
    expect(session.client.getSnapshot().participants.map((p) => p.nickname)).toEqual(['Ana']);
    expect(socket.sent).toEqual([{ type: 'room.snapshot.request', payload: {} }]);
    // O snapshot novo libera um novo pedido e volta a aceitar eventos maiores.
    socket.snapshot(11);
    socket.joined(12);
    expect(session.client.getSnapshot().participants.map((p) => p.nickname)).toEqual([
      'Ana',
      'Bia',
    ]);
  });

  it('network drop: shows a discreet reconnection, keeps the room and returns with a new snapshot', () => {
    const { session, sockets, open } = setup();
    const first = open();
    first.accept();
    first.snapshot(5);
    first.handlers.close(1006);
    expect(session.getState().connection).toEqual({ status: 'reconnecting' });
    expect(session.getState().room?.name).toBe('Estande');
    expect(session.client.getSnapshot().connection).toBe('reconnecting');
    expect(session.client.getSnapshot().participants).toHaveLength(1);
    expect(sockets).toHaveLength(1);
  });

  it('room closed: ends without reconnecting, with the reason', () => {
    const { session, open } = setup();
    const socket = open();
    socket.accept();
    socket.snapshot(1);
    socket.receive('room.closed', { reason: 'closed' }, 2);
    socket.handlers.close(CLOSE_CODES.ROOM_CLOSED);
    expect(session.getState().connection).toEqual({
      status: 'ended',
      end: { reason: 'room-closed', roomClosed: 'closed' },
    });
  });

  it('credential refused: ends with the server code', () => {
    const { session, open } = setup();
    const socket = open();
    socket.receive('connection.rejected', { code: 'SESSION_EXPIRED', message: 'x' });
    socket.handlers.close(CLOSE_CODES.UNAUTHENTICATED);
    expect(session.getState().connection).toEqual({
      status: 'ended',
      end: { reason: 'rejected', code: 'SESSION_EXPIRED' },
    });
  });

  it('stop closes the connection', () => {
    const { session, open } = setup();
    const socket = open();
    session.stop();
    expect(socket.closedWith).toBe(1000);
  });
});

describe('reduceRoom', () => {
  const room: DisplayRoomInfo = {
    status: 'OPEN',
    locale: 'en-GB',
    name: 'Room',
    maxParticipants: 10,
    publicCode: null,
  };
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

  it('ignores messages that do not change the room and does not create a room from status', () => {
    expect(reduceRoom(room, message('room.participant.joined', {}))).toBe(room);
    expect(reduceRoom(null, message('room.status.changed', { status: 'CLOSED' }))).toBeNull();
  });
});
