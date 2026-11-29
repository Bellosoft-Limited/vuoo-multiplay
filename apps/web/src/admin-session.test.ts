import { CLOSE_CODES, PROTOCOL_VERSION, type ErrorCode } from '@vuoo/contracts';
import type { RealtimeSocket, RealtimeSocketHandlers } from '@vuoo/realtime-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAdminSession, type AdminSessionOptions } from './admin-session.js';

// The Admin session requests a single-use credential per connection (ADR-0004) and connects the realtime
// to the SDK experience client, which mounts the `admin` entrypoint.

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
  accept(): void {
    this.receive('connection.accepted', { clientType: 'HOST', resumed: false });
  }
  snapshot(sequence: number, experience: object | null = null): void {
    this.receive(
      'room.snapshot',
      {
        room: { status: 'OPEN', name: 'Booth', maxParticipants: 30 },
        participants: [{ participantId: ANA, nickname: 'Ana', presence: 'CONNECTED' }],
        experience,
      },
      sequence,
    );
  }
  reject(code: ErrorCode, closeCode: number = CLOSE_CODES.UNAUTHENTICATED): void {
    this.receive('connection.rejected', { code, message: 'x' });
    this.handlers.close(closeCode);
  }
  drop(code = 1006): void {
    this.handlers.close(code);
  }
}

function setup(overrides: Partial<AdminSessionOptions> = {}) {
  const sockets: FakeSocket[] = [];
  const credentials: string[] = [];
  let issued = 0;
  const fetchCredential = vi.fn(() => {
    issued += 1;
    const credential = `admin-credential-${String(issued).padStart(4, '0')}-0123456789`;
    credentials.push(credential);
    return Promise.resolve(credential);
  });
  const session = createAdminSession({
    url: 'wss://example.test/realtime',
    fetchCredential,
    isRetryable: () => false,
    random: () => 0,
    createSocket: (_url, handlers) => {
      const socket = new FakeSocket(handlers);
      sockets.push(socket);
      return socket;
    },
    ...overrides,
  });
  const socket = (): FakeSocket => {
    const last = sockets.at(-1);
    if (!last) throw new Error('no socket');
    return last;
  };
  /** Connects and delivers the snapshot, leaving the socket accepted. */
  async function connect(): Promise<FakeSocket> {
    session.start();
    await vi.advanceTimersByTimeAsync(0);
    socket().handlers.open();
    socket().accept();
    socket().snapshot(1);
    return socket();
  }
  return { session, sockets, socket, credentials, fetchCredential, connect };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('createAdminSession', () => {
  it('requests a credential, authenticates by message and delivers the snapshot to the experience client', async () => {
    const { session, socket, connect, credentials } = setup();
    expect(session.getConnection()).toEqual({ status: 'connecting' });
    await connect();

    expect(socket().sent[0]).toEqual({
      type: 'connection.authenticate',
      payload: { credential: credentials[0] },
    });
    expect(session.getConnection()).toEqual({ status: 'connected' });
    const snapshot = session.client.getSnapshot();
    expect(snapshot.connection).toBe('connected');
    expect(snapshot.instanceStatus).toBe('NOT_STARTED');
    expect(snapshot.participants).toHaveLength(1);
    session.stop();
  });

  it('the new-experience notice requests the snapshot and the state starts reflecting the instance', async () => {
    const { session, socket, connect } = setup();
    await connect();
    socket().receive('experience.ready', { key: 'vuoo.typeshot', status: 'READY' }, 2);
    expect(socket().sent.at(-1)?.type).toBe('room.snapshot.request');
    socket().snapshot(3, {
      key: 'vuoo.typeshot',
      status: 'RUNNING',
      stateVersion: 1,
      state: { roundNumber: 1 },
      configuration: {},
    });
    expect(session.client.getSnapshot().instanceStatus).toBe('RUNNING');
    expect(session.client.experienceKey).toBe('vuoo.typeshot');
    session.stop();
  });

  it('the host command goes out as host.command over the open connection', async () => {
    const { session, socket, connect } = setup();
    await connect();
    session.client.createUiSession();
    socket().snapshot(2, {
      key: 'vuoo.typeshot',
      status: 'RUNNING',
      stateVersion: 1,
      state: null,
      configuration: {},
    });
    const ui = session.client.createUiSession();
    expect(ui).not.toBeNull();
    void ui?.context.sendCommand('typeshot.round.reset', {});
    expect(socket().sent.at(-1)).toEqual({
      type: 'host.command',
      payload: { command: 'typeshot.round.reset', data: {} },
    });
    session.stop();
  });

  it('on drop, requests another credential instead of presenting the old one and returns to the connected state', async () => {
    const { session, sockets, socket, connect, credentials, fetchCredential } = setup();
    const first = await connect();
    first.drop();
    await Promise.resolve();
    // Before the new credential arrives, the screen and the experience client both show the drop.
    expect(session.getConnection()).toEqual({ status: 'reconnecting' });
    expect(session.client.getSnapshot().connection).toBe('reconnecting');

    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchCredential).toHaveBeenCalledTimes(2);
    expect(sockets).toHaveLength(2);
    expect(credentials[1]).not.toBe(credentials[0]);
    expect(socket().handlers).not.toBe(first.handlers);
    socket().handlers.open();
    expect(socket().sent[0]).toEqual({
      type: 'connection.authenticate',
      payload: { credential: credentials[1] },
    });
    socket().accept();
    socket().snapshot(1);
    expect(session.getConnection()).toEqual({ status: 'connected' });
    expect(session.client.getSnapshot().connection).toBe('connected');
    // The old connection does not reconnect on its own with the already-used credential.
    expect(sockets).toHaveLength(2);
    session.stop();
  });

  it('a closed or restarted room ends the session without requesting another credential', async () => {
    const { session, socket, connect, fetchCredential } = setup();
    await connect();
    socket().receive('room.closed', { reason: 'restarted' }, 2);
    socket().drop(CLOSE_CODES.ROOM_CLOSED);
    expect(session.getConnection()).toEqual({ status: 'ended', reason: 'room-closed' });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchCredential).toHaveBeenCalledTimes(1);
    session.stop();
  });

  it('a credential refused as expired is retried and abandoned after a few refusals', async () => {
    const { session, socket, sockets, fetchCredential } = setup();
    session.start();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await vi.advanceTimersByTimeAsync(20_000);
      socket().handlers.open();
      socket().reject('UNAUTHENTICATED');
    }
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchCredential).toHaveBeenCalledTimes(3);
    expect(sockets).toHaveLength(3);
    expect(session.getConnection()).toEqual({ status: 'ended', reason: 'unavailable' });
    session.stop();
  });

  it('credential fetch failure: network errors are retried; any other error ends the session', async () => {
    let calls = 0;
    const network = setup({
      isRetryable: () => true,
      fetchCredential: () => {
        calls += 1;
        return calls < 2 ? Promise.reject(new Error('network')) : Promise.resolve('c'.repeat(40));
      },
    });
    network.session.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(network.session.getConnection()).toEqual({ status: 'reconnecting' });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(network.sockets).toHaveLength(1);
    network.session.stop();

    const final = setup({ fetchCredential: () => Promise.reject(new Error('room closed')) });
    final.session.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(final.session.getConnection()).toEqual({ status: 'ended', reason: 'unavailable' });
    expect(final.sockets).toHaveLength(0);
    final.session.stop();
  });

  it('discards an out-of-order message and requests a new snapshot (docs/realtime-protocol.md §11)', async () => {
    const { session, socket, connect } = setup();
    await connect();
    socket().receive(
      'room.participant.joined',
      {
        participant: { participantId: ANA, nickname: 'Ana', presence: 'CONNECTED' },
      },
      1,
    );
    expect(socket().sent.at(-1)?.type).toBe('room.snapshot.request');
    session.stop();
  });

  it('stopping the session closes the connection, cancels what was scheduled and no longer requests a credential', async () => {
    const { session, connect, fetchCredential } = setup();
    const first = await connect();
    first.drop();
    session.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchCredential).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);

    const running = setup();
    const live = await running.connect();
    running.session.stop();
    expect(live.closedWith).toBe(1000);
  });
});
