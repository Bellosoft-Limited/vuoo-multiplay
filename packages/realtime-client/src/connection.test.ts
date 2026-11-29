import { CLOSE_CODES, PROTOCOL_VERSION, type ErrorCode } from '@vuoo/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createRealtimeConnection,
  type RealtimeConnectionOptions,
  type RealtimeConnectionState,
  type RealtimeSocket,
  type RealtimeSocketHandlers,
} from './connection.js';

// Automatic client reconnection with exponential backoff and jitter (ADR-0002; docs/realtime-protocol.md §12).

const CREDENTIAL = 'credential-0123456789abcdef';
const SESSION = '0b6b2f4e-5c1d-4a8e-9f3a-2d7c6b5a4e31';
const PARTICIPANT = '7f1e2d3c-4b5a-4c6d-8e9f-0a1b2c3d4e5f';

class FakeSocket implements RealtimeSocket {
  sent: { type: string; messageId: string; payload: unknown }[] = [];
  closedWith: number | undefined;

  constructor(
    readonly url: string,
    readonly handlers: RealtimeSocketHandlers,
  ) {}

  send(data: string): void {
    const parsed = JSON.parse(data) as {
      protocolVersion: number;
      type: string;
      messageId: string;
      payload: unknown;
    };
    expect(parsed.protocolVersion).toBe(PROTOCOL_VERSION);
    this.sent.push({ type: parsed.type, messageId: parsed.messageId, payload: parsed.payload });
  }
  close(code?: number): void {
    this.closedWith = code;
  }

  open(): void {
    this.handlers.open();
  }
  receive(type: string, payload: object, room = false): void {
    const message = {
      protocolVersion: PROTOCOL_VERSION,
      messageId: crypto.randomUUID(),
      serverTime: new Date().toISOString(),
      type,
      payload,
      ...(room ? { roomSessionId: SESSION, sequence: 1 } : {}),
    };
    this.handlers.message(JSON.stringify(message));
  }
  accept(resumed = false): void {
    this.receive('connection.accepted', {
      clientType: 'CONTROLLER',
      resumed,
      participant: { participantId: PARTICIPANT, nickname: 'Ana' },
    });
  }
  reject(code: ErrorCode, closeCode: number = CLOSE_CODES.UNAUTHENTICATED): void {
    this.receive('connection.rejected', { code, message: 'x' });
    this.drop(closeCode);
  }
  drop(code = 1006): void {
    this.handlers.close(code);
  }
}

function setup(overrides: Partial<RealtimeConnectionOptions> = {}) {
  const sockets: FakeSocket[] = [];
  const states: RealtimeConnectionState[] = [];
  const messages: string[] = [];
  const connection = createRealtimeConnection({
    url: 'wss://example.test/realtime',
    credential: CREDENTIAL,
    createSocket: (url, handlers) => {
      const socket = new FakeSocket(url, handlers);
      sockets.push(socket);
      return socket;
    },
    random: () => 0.5,
    onStateChange: (state) => states.push(state),
    onMessage: (message) => messages.push(message.type),
    ...overrides,
  });
  const last = (): FakeSocket => {
    const socket = sockets.at(-1);
    if (!socket) throw new Error('nenhum socket');
    return socket;
  };
  return { connection, sockets, states, messages, last };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('createRealtimeConnection', () => {
  it('authenticates with the credential in the payload as the first message, never in the URL', () => {
    const { connection, last } = setup();
    connection.start();
    expect(connection.state).toEqual({ status: 'connecting', attempt: 0 });
    expect(last().url).toBe('wss://example.test/realtime');
    expect(last().url).not.toContain(CREDENTIAL);

    last().open();
    expect(last().sent).toHaveLength(1);
    expect(last().sent[0]).toMatchObject({
      type: 'connection.authenticate',
      payload: { credential: CREDENTIAL },
    });
    last().accept();
    expect(connection.state).toEqual({ status: 'connected', resumed: false });
  });

  it('drop: reconnects with growing wait and jitter, always between 0.5 s and 10 s', () => {
    const { connection, sockets, states, last } = setup({ random: () => 1 });
    connection.start();
    last().open();
    last().accept();

    const expected = [1_000, 2_000, 4_000, 8_000, 10_000, 10_000];
    for (const delayMs of expected) {
      last().drop();
      expect(connection.state).toMatchObject({ status: 'reconnecting', delayMs });
      const before = sockets.length;
      vi.advanceTimersByTime(delayMs - 1);
      expect(sockets).toHaveLength(before);
      vi.advanceTimersByTime(1);
      expect(sockets).toHaveLength(before + 1);
    }
    const waits = states.flatMap((s) => (s.status === 'reconnecting' ? [s.delayMs] : []));
    expect(waits).toEqual(expected);
  });

  it('an accepted reconnection resets the backoff and arrives with resumed: true', () => {
    const { connection, last, messages } = setup({ random: () => 0 });
    connection.start();
    last().open();
    last().accept();
    last().drop();
    vi.advanceTimersByTime(500);
    last().drop(); // failed before opening
    expect(connection.state).toMatchObject({ status: 'reconnecting', attempt: 2 });
    vi.advanceTimersByTime(500);

    last().open();
    expect(last().sent.map((m) => m.type)).toEqual(['connection.authenticate']);
    last().accept(true);
    last().receive(
      'room.snapshot',
      { room: { status: 'OPEN' }, participants: [], experience: null },
      true,
    );
    expect(connection.state).toEqual({ status: 'connected', resumed: true });
    expect(messages.slice(-2)).toEqual(['connection.accepted', 'room.snapshot']);

    last().drop();
    expect(connection.state).toMatchObject({ status: 'reconnecting', attempt: 1, delayMs: 500 });
  });

  it('graceful server shutdown (4503) and heartbeat (4409) are retryable', () => {
    const { connection, last, sockets } = setup();
    connection.start();
    last().open();
    last().accept();
    last().receive('room.closed', { reason: 'shutdown' }, true);
    last().drop(CLOSE_CODES.SERVER_SHUTDOWN);
    expect(connection.state.status).toBe('reconnecting');
    vi.advanceTimersByTime(10_000);
    last().drop(CLOSE_CODES.HEARTBEAT_TIMEOUT);
    expect(connection.state.status).toBe('reconnecting');
    vi.advanceTimersByTime(10_000);
    expect(sockets).toHaveLength(3);
  });

  it.each<[ErrorCode]>([['SESSION_EXPIRED'], ['UNAUTHENTICATED'], ['ROOM_NOT_OPEN']])(
    'refuses %s: stops trying',
    (code) => {
      const { connection, last, sockets } = setup();
      connection.start();
      last().open();
      last().reject(code);
      expect(connection.state).toEqual({ status: 'ended', end: { reason: 'rejected', code } });
      vi.advanceTimersByTime(60_000);
      expect(sockets).toHaveLength(1);
    },
  );

  it('retryable refusal (RATE_LIMITED, INTERNAL_ERROR): tries again with backoff', () => {
    const { connection, last, sockets } = setup();
    connection.start();
    last().open();
    last().reject('RATE_LIMITED');
    expect(connection.state).toMatchObject({ status: 'reconnecting', attempt: 1 });
    vi.advanceTimersByTime(750);
    last().open();
    last().reject('INTERNAL_ERROR');
    expect(connection.state).toMatchObject({ status: 'reconnecting', attempt: 2, delayMs: 1_250 });
    vi.advanceTimersByTime(1_250);
    expect(sockets).toHaveLength(3);
  });

  it.each([
    [CLOSE_CODES.REPLACED, { reason: 'replaced' }],
    [CLOSE_CODES.LEFT, { reason: 'left' }],
    [CLOSE_CODES.INVALID_HANDSHAKE, { reason: 'unauthenticated' }],
    [CLOSE_CODES.UNAUTHENTICATED, { reason: 'unauthenticated' }],
  ])('final close %i: does not reconnect', (code, end) => {
    const { connection, last, sockets } = setup();
    connection.start();
    last().open();
    last().accept();
    last().drop(code);
    expect(connection.state).toEqual({ status: 'ended', end });
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
  });

  it('room closed or restarted (room.closed and 4000): does not reconnect and reports the reason', () => {
    const { connection, last } = setup();
    connection.start();
    last().open();
    last().accept();
    last().receive('room.closed', { reason: 'restarted' }, true);
    last().drop(CLOSE_CODES.ROOM_CLOSED);
    expect(connection.state).toEqual({
      status: 'ended',
      end: { reason: 'room-closed', roomClosed: 'restarted' },
    });
  });

  it('resume tries immediately when waiting for the backoff and does nothing in other states', () => {
    const { connection, last, sockets } = setup({ random: () => 1 });
    connection.resume(); // idle: no effect
    expect(sockets).toHaveLength(0);

    connection.start();
    connection.resume(); // connecting: no effect
    expect(sockets).toHaveLength(1);
    last().open();
    last().accept();
    connection.resume(); // connected: no effect
    expect(sockets).toHaveLength(1);

    last().drop();
    expect(connection.state).toMatchObject({ status: 'reconnecting', delayMs: 1_000 });
    connection.resume();
    expect(sockets).toHaveLength(2);
    expect(connection.state).toMatchObject({ status: 'connecting', attempt: 1 });
    // The cancelled deadline does not open a third socket.
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(2);

    last().open();
    last().accept(true);
    expect(connection.state).toEqual({ status: 'connected', resumed: true });

    connection.stop();
    connection.resume(); // ended: no effect
    expect(sockets).toHaveLength(2);
  });

  it('stop cancels the scheduled reconnection and closes the open socket', () => {
    const { connection, last, sockets } = setup();
    connection.start();
    last().open();
    last().accept();
    last().drop();
    connection.stop();
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
    expect(connection.state).toEqual({ status: 'ended', end: { reason: 'stopped' } });

    const other = setup();
    other.connection.start();
    other.last().open();
    other.connection.stop();
    expect(other.last().closedWith).toBe(1000);
    other.last().drop(1000); // late events from the old socket are ignored
    expect(other.connection.state).toEqual({ status: 'ended', end: { reason: 'stopped' } });
    other.connection.start();
    expect(other.sockets).toHaveLength(1);
  });

  it('a failure to create the socket counts as an attempt and schedules the next one', () => {
    let calls = 0;
    const sockets: FakeSocket[] = [];
    const connection = createRealtimeConnection({
      url: 'wss://example.test/realtime',
      credential: CREDENTIAL,
      random: () => 0,
      createSocket: (url, handlers) => {
        calls += 1;
        if (calls === 1) throw new Error('offline');
        const socket = new FakeSocket(url, handlers);
        sockets.push(socket);
        return socket;
      },
    });
    connection.start();
    expect(connection.state).toMatchObject({ status: 'reconnecting', attempt: 1, delayMs: 500 });
    vi.advanceTimersByTime(500);
    expect(sockets).toHaveLength(1);
  });

  it('send only with an accepted connection; invalid server messages are discarded', () => {
    const { connection, last, messages } = setup();
    connection.start();
    expect(connection.send('controller.command', { command: 'tap', data: {} })).toBeNull();
    last().open();
    last().handlers.message('not json');
    last().handlers.message(JSON.stringify({ type: 'connection.accepted' }));
    expect(messages).toEqual([]);
    expect(connection.state.status).toBe('connecting');

    last().accept();
    const id = connection.send('controller.command', { command: 'tap', data: { n: 1 } });
    expect(id).toEqual(expect.any(String));
    expect(last().sent.at(-1)).toEqual({
      type: 'controller.command',
      messageId: id,
      payload: { command: 'tap', data: { n: 1 } },
    });
    // Resend after reconnection with the same messageId (server deduplication, docs/realtime-protocol.md §11).
    expect(
      connection.send('controller.command', { command: 'tap', data: { n: 1 } }, id ?? ''),
    ).toBe(id);
  });

  it('rejects an invalid backoff configuration', () => {
    expect(() =>
      createRealtimeConnection({
        url: 'wss://example.test/realtime',
        credential: CREDENTIAL,
        backoff: { initialDelayMs: 0, maxDelayMs: 10_000 },
      }),
    ).toThrow(RangeError);
  });
});
