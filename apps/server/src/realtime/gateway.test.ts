import { afterEach, describe, expect, it } from 'vitest';

import { CLOSE_CODES } from '@vuoo/contracts';
import type { ConnectionIdentity } from '@vuoo/multiplayer-core';

import {
  admin,
  controller,
  display,
  roomContext,
  roomSession,
  startTestServer,
  type TestClient,
  type TestServer,
} from './test-support.js';

// Technical proof of the Realtime Core and the QA-P / QA-I / QA-X suites of docs/testing.md.
let server: TestServer | undefined;
afterEach(async () => {
  await server?.stop();
  server = undefined;
});

async function start(overrides: Parameters<typeof startTestServer>[0] = {}) {
  server = await startTestServer(overrides);
  return server;
}

describe('authentication (QA-P01)', () => {
  it('Display, Admin and Controller receive connection.accepted with their type and then the snapshot', async () => {
    const s = await start();
    const room = roomSession();
    for (const identity of [display(room), admin(room), controller(room, 'Ana')]) {
      const client = await s.join(identity);
      expect(client.types().slice(0, 2)).toEqual(['connection.accepted', 'room.snapshot']);
      expect(client.first('connection.accepted').payload.clientType).toBe(identity.clientType);
    }
  });

  it('closes the connection without authentication within the deadline', async () => {
    const s = await start({ authTimeoutMs: 100 });
    const client = await s.open();
    expect((await client.closed).code).toBe(CLOSE_CODES.AUTHENTICATION_TIMEOUT);
  });

  it('first message other than connection.authenticate is rejected and closes the connection', async () => {
    const s = await start();
    const client = await s.open();
    client.send('room.snapshot.request', {});
    const rejected = await client.next('connection.rejected');
    expect(rejected.payload.code).toBe('UNAUTHENTICATED');
    expect((await client.closed).code).toBe(CLOSE_CODES.INVALID_HANDSHAKE);
  });

  it('unknown credential is rejected without echoing the token (QA-X01)', async () => {
    const s = await start();
    const client = await s.open();
    const credential = 'invented-credential-long-enough';
    client.send('connection.authenticate', { credential });
    const rejected = await client.next('connection.rejected');
    expect(rejected.payload.code).toBe('UNAUTHENTICATED');
    expect(JSON.stringify(client.received)).not.toContain(credential);
    expect((await client.closed).code).toBe(CLOSE_CODES.UNAUTHENTICATED);
  });

  it('revoked credential is rejected with SESSION_EXPIRED (QA-I04)', async () => {
    const s = await start();
    const credential = s.credentials.issue(controller(roomSession(), 'Ana'));
    s.credentials.revoke(credential);
    const client = await s.open();
    client.send('connection.authenticate', { credential });
    expect((await client.next('connection.rejected')).payload.code).toBe('SESSION_EXPIRED');
  });

  it('path other than /realtime does not upgrade', async () => {
    const s = await start();
    await expect(s.open({ path: '/other' })).rejects.toThrow();
  });
});

describe('isolation between rooms (QA-P03, QA-I01, QA-I02)', () => {
  it('events of one room do not reach another', async () => {
    const s = await start();
    const roomA = roomSession();
    const roomB = roomSession();
    const displayA = await s.join(display(roomA));
    const displayB = await s.join(display(roomB));

    await s.join(controller(roomA, 'Ana'));
    await displayA.next('room.participant.joined', (m) => m.payload.participant.nickname === 'Ana');

    // An event in B after the one in A guarantees that, if anything from A leaked into B, it would already have arrived.
    await s.join(controller(roomB, 'Bia'));
    await displayB.next('room.participant.joined', (m) => m.payload.participant.nickname === 'Bia');

    const nicknamesSeenByB = displayB.received.flatMap((m) =>
      m.type === 'room.participant.joined' ? [m.payload.participant.nickname] : [],
    );
    expect(nicknamesSeenByB).toEqual(['Bia']);
    expect(
      displayB.received.every((m) => !('roomSessionId' in m) || m.roomSessionId === roomB),
    ).toBe(true);
  });

  it('roomSessionId in the payload does not change the room of the connection (QA-I03)', async () => {
    const s = await start();
    const roomA = roomSession();
    const roomB = roomSession();
    const ana = await s.join(controller(roomA, 'Ana'));
    const messageId = ana.send('controller.leave', { roomSessionId: roomB } as never);
    const error = await ana.next('protocol.error', (m) => m.payload.correlationId === messageId);
    expect(error.payload.code).toBe('INVALID_MESSAGE');
  });
});

describe('commands (QA-P04 a QA-P07, QA-I05)', () => {
  it('Display cannot send a participant command', async () => {
    const s = await start();
    const viewer = await s.join(display(roomSession()));
    const messageId = viewer.send('controller.command', {
      command: 'typeshot.game.start',
      data: {},
    });
    const error = await viewer.next('protocol.error', (m) => m.payload.correlationId === messageId);
    expect(error.payload.code).toBe('FORBIDDEN');
  });

  it('invalid JSON and unsupported version generate an error without dropping the connection', async () => {
    const s = await start();
    const viewer = await s.join(display(roomSession()));
    viewer.sendRaw('{this is not json');
    expect((await viewer.next('protocol.error')).payload).toMatchObject({
      code: 'INVALID_MESSAGE',
      correlationId: null,
    });

    viewer.sendRaw(
      JSON.stringify({
        protocolVersion: 2,
        messageId: crypto.randomUUID(),
        type: 'controller.leave',
        payload: {},
      }),
    );
    expect((await viewer.next('protocol.error')).payload.code).toBe('UNSUPPORTED_PROTOCOL_VERSION');

    viewer.send('room.snapshot.request', {});
    await viewer.next('room.snapshot');
  });

  it('repeated command receives the same response (deduplication by messageId)', async () => {
    const s = await start();
    const ana = await s.join(controller(roomSession(), 'Ana'));
    const messageId = ana.send('controller.command', { command: 'typeshot.game.start', data: {} });
    const first = await ana.next('protocol.error', (m) => m.payload.correlationId === messageId);
    ana.send('controller.command', { command: 'typeshot.game.start', data: {} }, messageId);
    const second = await ana.next('protocol.error', (m) => m.payload.correlationId === messageId);
    expect(second).toEqual(first);
  });

  it('explicit exit receives ACK and the Display sees room.participant.left', async () => {
    const s = await start();
    const room = roomSession();
    const viewer = await s.join(display(room));
    const ana = await s.join(controller(room, 'Ana'));
    const messageId = ana.send('controller.leave', {});
    expect((await ana.next('command.ack')).payload.correlationId).toBe(messageId);
    expect((await ana.closed).code).toBe(CLOSE_CODES.LEFT);
    await viewer.next('room.participant.left');
  });
});

describe('limites (QA-X02, QA-X03)', () => {
  it('too many messages receive RATE_LIMITED', async () => {
    const s = await start({ rateLimitPerSecond: 1, rateLimitBurst: 3 });
    const viewer = await s.join(display(roomSession()));
    for (let i = 0; i < 4; i += 1) viewer.send('room.snapshot.request', {});
    const error = await viewer.next('protocol.error');
    expect(error.payload).toMatchObject({ code: 'RATE_LIMITED', retryable: true });
  });

  it('message above the size limit closes the connection (1009)', async () => {
    const s = await start({ maxMessageBytes: 1024 });
    const viewer = await s.join(display(roomSession()));
    viewer.sendRaw('x'.repeat(2048));
    expect((await viewer.closed).code).toBe(1009);
  });
});

describe('heartbeat and reconnection (QA-P10)', () => {
  it('client without pong is disconnected and the Display sees DISCONNECTED', async () => {
    const s = await start({ heartbeatIntervalMs: 40, heartbeatTimeoutMs: 100 });
    const room = roomSession();
    const viewer = await s.join(display(room));
    const credential = s.credentials.issue(controller(room, 'Ana'));
    const silent = await s.open({ autoPong: false });
    silent.send('connection.authenticate', { credential });
    await silent.next('room.snapshot');

    await silent.closed;
    const event = await viewer.next('room.participant.disconnected');
    expect(event.payload.participant.presence).toBe('DISCONNECTED');
  });

  it('reconnection with the same credential keeps the identity and brings a snapshot', async () => {
    const s = await start();
    const room = roomSession();
    const viewer = await s.join(display(room));
    const ana = await s.join(controller(room, 'Ana'));
    const participantId = ana.first('connection.accepted').payload.participant?.participantId;
    expect(participantId).toBeDefined();

    ana.socket.terminate();
    await viewer.next('room.participant.disconnected');

    const again = await s.open();
    again.send('connection.authenticate', { credential: ana.credential });
    const accepted = await again.next('connection.accepted');
    expect(accepted.payload).toMatchObject({ resumed: true, participant: { participantId } });
    const snapshot = await again.next('room.snapshot');
    expect(snapshot.payload.self).toMatchObject({ participantId, presence: 'CONNECTED' });
    await viewer.next(
      'room.participant.reconnected',
      (m) => m.payload.participant.participantId === participantId,
    );
  });

  it('after the reconnection window the participant expires and does not return', async () => {
    const s = await start({ resumeWindowMs: 100 });
    const room = roomSession();
    const viewer = await s.join(display(room));
    const ana = await s.join(controller(room, 'Ana'));
    ana.socket.terminate();
    await viewer.next('room.participant.expired');

    const again = await s.open();
    again.send('connection.authenticate', { credential: ana.credential });
    expect((await again.next('connection.rejected')).payload.code).toBe('SESSION_EXPIRED');
  });

  it('a second connection with the same credential replaces the first', async () => {
    const s = await start();
    const room = roomSession();
    const ana = await s.join(controller(room, 'Ana'));
    const again = await s.open();
    again.send('connection.authenticate', { credential: ana.credential });
    await again.next('room.snapshot');
    expect((await ana.closed).code).toBe(CLOSE_CODES.REPLACED);
  });
});

describe('ordering and closing (QA-P08)', () => {
  it('sequence received by the Display is strictly increasing', async () => {
    const s = await start();
    const room = roomSession();
    const viewer = await s.join(display(room));
    for (const nickname of ['Ana', 'Bia', 'Caio']) await s.join(controller(room, nickname));
    await viewer.next('room.participant.joined', (m) => m.payload.participant.nickname === 'Caio');

    const sequences = viewer.received.flatMap((m) => ('sequence' in m ? [m.sequence] : []));
    expect(sequences).toEqual([...sequences].sort((a, b) => a - b));
    expect(new Set(sequences).size).toBe(sequences.length);
  });

  it('closing the room notifies and disconnects everyone', async () => {
    const s = await start();
    const room = roomSession();
    const viewer = await s.join(display(room));
    const ana = await s.join(controller(room, 'Ana'));
    await s.gateway.closeRoom(room, 'closed');

    expect((await ana.next('room.closed')).payload.reason).toBe('closed');
    expect((await viewer.closed).code).toBe(CLOSE_CODES.ROOM_CLOSED);
  });

  it('credential of an ended session does not reopen the room (QA-I04)', async () => {
    const s = await start();
    const room = roomSession();
    const ana = await s.join(controller(room, 'Ana'));
    await s.gateway.closeRoom(room, 'restarted');
    await ana.closed;

    const again = await s.open();
    again.send('connection.authenticate', { credential: ana.credential });
    expect((await again.next('connection.rejected')).payload.code).toBe('ROOM_NOT_OPEN');
    expect(s.gateway.roomCount).toBe(0);
  });
});

describe('authentication attempts per IP (QA-X05)', () => {
  it('refusals above the limit receive RATE_LIMITED and close with 4401, even with a valid credential', async () => {
    const s = await start({ authFailuresPerMinute: 3 });
    for (let i = 0; i < 3; i += 1) {
      const client = await s.open();
      client.send('connection.authenticate', { credential: `inventada-${i}-0123456789` });
      expect((await client.next('connection.rejected')).payload.code).toBe('UNAUTHENTICATED');
    }
    const credential = s.credentials.issue(display(roomSession()));
    const blocked = await s.open();
    blocked.send('connection.authenticate', { credential });
    expect((await blocked.next('connection.rejected')).payload).toMatchObject({
      code: 'RATE_LIMITED',
    });
    expect((await blocked.closed).code).toBe(CLOSE_CODES.UNAUTHENTICATED);
  });

  it('resolver failure receives INTERNAL_ERROR and does not count as a refusal', async () => {
    server = await startTestServer(
      { authFailuresPerMinute: 1 },
      {
        resolve: () => Promise.reject(new Error('database down')),
      },
    );
    for (let i = 0; i < 2; i += 1) {
      const client = await server.open();
      client.send('connection.authenticate', { credential: `qualquer-${i}-0123456789` });
      expect((await client.next('connection.rejected')).payload.code).toBe('INTERNAL_ERROR');
    }
  });

  it('parallel burst of unknown credentials does not reach the resolver more than the limit', async () => {
    const limit = 3;
    let calls = 0;
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const s = await startTestServer(
      { authFailuresPerMinute: limit },
      {
        async resolve() {
          calls += 1;
          await gate;
          return { ok: false, code: 'UNAUTHENTICATED' };
        },
      },
    );
    server = s;
    const clients = await Promise.all(Array.from({ length: limit + 5 }, () => s.open()));
    clients.forEach((client, i) => {
      client.send('connection.authenticate', { credential: `inventada-${i}-0123456789` });
    });
    await expect.poll(() => calls).toBe(limit);
    release();

    const codes = await Promise.all(
      clients.map(async (client) => (await client.next('connection.rejected')).payload.code),
    );
    expect(calls).toBe(limit);
    expect(codes.filter((code) => code === 'UNAUTHENTICATED')).toHaveLength(limit);
    expect(codes.filter((code) => code === 'RATE_LIMITED')).toHaveLength(5);
  });

  it('parallel burst of valid credentials behind the same IP waits its turn and passes', async () => {
    const s = await start({ authFailuresPerMinute: 2 });
    const room = roomSession();
    const clients = await Promise.all(
      Array.from({ length: 8 }, async (_, i) => {
        const client = await s.open();
        client.send('connection.authenticate', {
          credential: s.credentials.issue(controller(room, `P${i}`)),
        });
        return client;
      }),
    );
    for (const client of clients) await client.next('room.snapshot');
    expect(s.gateway.connectionCount).toBe(8);
  });

  it('accepted authentications do not count: mass reconnection behind the same IP passes', async () => {
    const s = await start({ authFailuresPerMinute: 1 });
    const room = roomSession();
    for (let i = 0; i < 5; i += 1) await s.join(controller(room, `P${i}`));
    expect(s.gateway.connectionCount).toBe(5);
  });
});

describe('LiveRoom created by the server', () => {
  it('refused attach rejects the connection and leaves no empty room in memory', async () => {
    const s = await start();
    const room = roomSession();
    // HOST without an owner: only a defective resolver would produce that identity.
    const credential = s.credentials.issue({
      clientType: 'HOST',
      roomSessionId: room,
      room: roomContext(room),
    });
    const client = await s.open();
    client.send('connection.authenticate', { credential });
    expect((await client.next('connection.rejected')).payload.code).toBe('UNAUTHENTICATED');
    expect((await client.closed).code).toBe(CLOSE_CODES.UNAUTHENTICATED);
    expect(s.gateway.roomCount).toBe(0);
  });

  it('a room without connections or pending participant leaves memory and returns on the next connection', async () => {
    const s = await start();
    const room = roomSession();
    const viewer = await s.join(display(room));
    expect(s.gateway.roomCount).toBe(1);
    viewer.socket.close();
    await expect.poll(() => s.gateway.roomCount).toBe(0);

    const again = await s.join(display(room));
    expect(again.first('room.snapshot').roomSessionId).toBe(room);
    expect(s.gateway.roomCount).toBe(1);
  });

  it('a disconnected participant holds the room until the resume window ends', async () => {
    const s = await start({ resumeWindowMs: 150 });
    const ana = await s.join(controller(roomSession(), 'Ana'));
    ana.socket.terminate();
    await ana.closed;
    expect(s.gateway.roomCount).toBe(1);
    await expect.poll(() => s.gateway.roomCount).toBe(0);
  });
});

/** Sequences of the room messages received after the given index. */
function sequencesAfter(client: TestClient, index: number): number[] {
  return client.received.slice(index + 1).flatMap((m) => ('sequence' in m ? [m.sequence] : []));
}

/** Highest sequence already received by the client. */
function lastSequence(client: TestClient): number {
  return Math.max(...client.received.flatMap((m) => ('sequence' in m ? [m.sequence] : [])));
}

describe('presence to the Display and the Admin (QA-P02)', () => {
  it('entry, exit and disconnection reach Display and Admin, never another Controller', async () => {
    const s = await start();
    const room = roomSession();
    const viewer = await s.join(display(room));
    const operator = await s.join(admin(room));
    const bia = await s.join(controller(room, 'Bia'));
    const ana = await s.join(controller(room, 'Ana'));
    const caio = await s.join(controller(room, 'Caio'));

    ana.send('controller.leave', {});
    await ana.closed;
    caio.socket.close();
    for (const watcher of [viewer, operator]) {
      await watcher.next('room.participant.disconnected');
      const presence = watcher.received
        .flatMap((m) => {
          if (!m.type.startsWith('room.participant.')) return [];
          const { participant } = m.payload as { participant: { nickname: string } };
          return [`${participant.nickname}:${m.type.slice('room.participant.'.length)}`];
        })
        .filter((entry) => !entry.startsWith('Bia'));
      expect(presence).toEqual(['Ana:joined', 'Caio:joined', 'Ana:left', 'Caio:disconnected']);
    }
    expect(bia.types().filter((type) => type.startsWith('room.participant.'))).toEqual([]);
  });
});

describe('gap recovery (QA-P09)', () => {
  it('room.snapshot.request returns the sequence of the last distributed event, and the following ones are greater', async () => {
    const s = await start();
    const room = roomSession();
    const watcher = await s.join(admin(room));
    const ana = await s.join(controller(room, 'Ana'));
    // Ana does not receive presence events: for her, the sequence has a gap.
    const bia = await s.join(controller(room, 'Bia'));
    bia.socket.close();
    await watcher.next('room.participant.disconnected');
    const lastDistributed = lastSequence(watcher);

    ana.send('room.snapshot.request', {});
    const snapshot = await ana.next('room.snapshot', (m) => m.sequence > 0);
    expect(snapshot.sequence).toBeGreaterThanOrEqual(lastDistributed);
    expect(snapshot.payload.self?.nickname).toBe('Ana');

    await s.join(controller(room, 'Caio'));
    const joined = await watcher.next('room.participant.joined');
    expect(joined.sequence).toBeGreaterThan(snapshot.sequence);
  });

  it('a Display that lost events asks for a snapshot and receives the full state; nothing goes out with a lower sequence afterwards', async () => {
    const s = await start();
    const room = roomSession();
    const viewer = await s.join(display(room));
    await s.join(controller(room, 'Ana'));
    await s.join(controller(room, 'Bia'));
    await viewer.next('room.participant.joined', (m) => m.payload.participant.nickname === 'Bia');
    const lastDistributed = lastSequence(viewer);

    // The client decides it lost something (e.g. a repeated sequence) and asks for the state again.
    viewer.send('room.snapshot.request', {});
    const snapshot = await viewer.next('room.snapshot');
    expect(snapshot.sequence).toBe(lastDistributed);
    expect(snapshot.payload.participants?.map((p) => p.nickname).sort()).toEqual(['Ana', 'Bia']);

    await s.join(controller(room, 'Caio'));
    await viewer.next('room.participant.joined', (m) => m.payload.participant.nickname === 'Caio');
    const after = sequencesAfter(viewer, viewer.received.indexOf(snapshot));
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((sequence) => sequence > snapshot.sequence)).toBe(true);
  });

  it('reconnection receives accepted and snapshot before any event, even with simultaneous entries', async () => {
    const s = await start();
    const room = roomSession();
    const watcher = await s.join(admin(room));
    const viewer = await s.join(display(room));
    viewer.socket.terminate();
    await viewer.closed;
    // Events the Display missed while it was away.
    await s.join(controller(room, 'Ana'));
    await watcher.next('room.participant.joined');
    const missed = lastSequence(watcher);

    const again = await s.open();
    again.send('connection.authenticate', { credential: viewer.credential });
    const joining = ['Bia', 'Caio', 'Duda'].map((nickname) => s.join(controller(room, nickname)));
    await Promise.all(joining);
    await watcher.next('room.participant.joined', (m) => m.payload.participant.nickname === 'Duda');
    await expect.poll(() => lastSequence(again)).toBe(lastSequence(watcher));

    expect(again.types().slice(0, 2)).toEqual(['connection.accepted', 'room.snapshot']);
    const snapshot = again.first('room.snapshot');
    expect(snapshot.sequence).toBeGreaterThanOrEqual(missed);
    expect(snapshot.payload.participants?.map((p) => p.nickname)).toContain('Ana');
    const after = sequencesAfter(again, 1);
    expect(after.every((sequence) => sequence > snapshot.sequence)).toBe(true);
    // Whoever joined after the snapshot arrived by event; nobody disappears or appears twice.
    const seen = new Set([
      ...(snapshot.payload.participants ?? []).map((p) => p.nickname),
      ...again.received.flatMap((m) =>
        m.type === 'room.participant.joined' ? [m.payload.participant.nickname] : [],
      ),
    ]);
    expect([...seen].sort()).toEqual(['Ana', 'Bia', 'Caio', 'Duda']);
  });
});

/** Responses (ACK or error) received with the given correlationId. */
function responsesTo(client: TestClient, messageId: string) {
  return client.received.filter(
    (m) =>
      (m.type === 'command.ack' || m.type === 'protocol.error') &&
      m.payload.correlationId === messageId,
  );
}

/** Opens and authenticates without answering the ping. */
async function joinSilently(s: TestServer, identity: ConnectionIdentity): Promise<TestClient> {
  const credential = s.credentials.issue(identity);
  const client = await s.open({ autoPong: false });
  client.send('connection.authenticate', { credential });
  await client.next('room.snapshot');
  return client;
}

/** Reopens the connection with the same credential and waits for the snapshot. */
async function reconnect(s: TestServer, credential: string): Promise<TestClient> {
  const client = await s.open();
  client.send('connection.authenticate', { credential });
  await client.next('room.snapshot');
  return client;
}

const COMMANDS = {
  'controller.command': { command: 'typeshot.game.start', data: {} },
  'host.command': { command: 'typeshot.round.reset', data: {} },
  'controller.leave': {},
} as const;

describe('correlated ACK and error (QA-P06)', () => {
  // Without an experience loaded, the authorized command receives EXPERIENCE_NOT_READY.
  const table = [
    ['DISPLAY', 'controller.command', 'FORBIDDEN'],
    ['DISPLAY', 'host.command', 'FORBIDDEN'],
    ['DISPLAY', 'controller.leave', 'FORBIDDEN'],
    ['HOST', 'controller.command', 'FORBIDDEN'],
    ['HOST', 'host.command', 'EXPERIENCE_NOT_READY'],
    ['HOST', 'controller.leave', 'FORBIDDEN'],
    ['CONTROLLER', 'controller.command', 'EXPERIENCE_NOT_READY'],
    ['CONTROLLER', 'host.command', 'FORBIDDEN'],
    ['CONTROLLER', 'controller.leave', 'command.ack'],
  ] as const;

  it.each(table)(
    '%s sends %s and receives exactly one response (%s) with the same correlationId',
    async (clientType, type, expected) => {
      const s = await start();
      const room = roomSession();
      const identity =
        clientType === 'DISPLAY'
          ? display(room)
          : clientType === 'HOST'
            ? admin(room)
            : controller(room, 'Ana');
      const client = await s.join(identity);
      const messageId = client.send(type, COMMANDS[type]);

      if (expected === 'command.ack') {
        await client.next('command.ack', (m) => m.payload.correlationId === messageId);
        await client.closed;
      } else {
        const error = await client.next(
          'protocol.error',
          (m) => m.payload.correlationId === messageId,
        );
        expect(error.payload.code).toBe(expected);
        // A later snapshot request serves as a fence: any extra response would already have arrived.
        client.send('room.snapshot.request', {});
        await client.next('room.snapshot');
      }
      const responses = responsesTo(client, messageId);
      expect(responses).toHaveLength(1);
      expect(responses[0]?.type).toBe(
        expected === 'command.ack' ? 'command.ack' : 'protocol.error',
      );
    },
  );

  it('RATE_LIMITED of a readable command carries the messageId; an unreadable message carries null', async () => {
    const s = await start({ rateLimitPerSecond: 0.01, rateLimitBurst: 2 });
    const ana = await s.join(controller(roomSession(), 'Ana'));
    ana.send('room.snapshot.request', {});
    await ana.next('room.snapshot');

    const messageId = ana.send('controller.command', COMMANDS['controller.command']);
    const limited = await ana.next('protocol.error', (m) => m.payload.code === 'RATE_LIMITED');
    expect(limited.payload).toMatchObject({ correlationId: messageId, retryable: true });
    expect(responsesTo(ana, messageId)).toHaveLength(1);

    ana.sendRaw('{unreadable');
    const unreadable = await ana.next('protocol.error', (m) => m.payload.code === 'RATE_LIMITED');
    expect(unreadable.payload.correlationId).toBeNull();
  });
});

describe('deduplication across reconnections (QA-P07)', () => {
  it('the Controller that resends the same messageId after reconnecting receives the identical response', async () => {
    const s = await start();
    const room = roomSession();
    const ana = await s.join(controller(room, 'Ana'));
    const messageId = ana.send('controller.command', COMMANDS['controller.command']);
    const first = await ana.next('protocol.error', (m) => m.payload.correlationId === messageId);
    ana.socket.terminate();
    await ana.closed;

    const again = await reconnect(s, ana.credential);
    again.send('controller.command', COMMANDS['controller.command'], messageId);
    const second = await again.next('protocol.error', (m) => m.payload.correlationId === messageId);
    expect(second).toEqual(first);
  });

  it('the Admin that resends over another connection receives the identical response', async () => {
    const s = await start();
    const room = roomSession();
    const identity = admin(room);
    const operator = await s.join(identity);
    const messageId = operator.send('host.command', COMMANDS['host.command']);
    const first = await operator.next(
      'protocol.error',
      (m) => m.payload.correlationId === messageId,
    );
    operator.socket.terminate();
    await operator.closed;

    // The Admin app requests a new credential for each connection (ADR-0004); the identity is the same.
    const again = await s.join(identity);
    again.send('host.command', COMMANDS['host.command'], messageId);
    const second = await again.next('protocol.error', (m) => m.payload.correlationId === messageId);
    expect(second).toEqual(first);
  });

  it('another administrator with the same messageId does not receive the memorized response', async () => {
    const s = await start();
    const room = roomSession();
    const first = await s.join(admin(room));
    const messageId = first.send('host.command', COMMANDS['host.command']);
    const original = await first.next(
      'protocol.error',
      (m) => m.payload.correlationId === messageId,
    );

    const other = await s.join(admin(room));
    other.send('host.command', COMMANDS['host.command'], messageId);
    const answer = await other.next('protocol.error', (m) => m.payload.correlationId === messageId);
    expect(answer.messageId).not.toBe(original.messageId);
  });
});

describe('heartbeat per client type (QA-P10)', () => {
  it.each(['DISPLAY', 'HOST'] as const)('%s without pong is also dropped', async (clientType) => {
    const s = await start({ heartbeatIntervalMs: 40, heartbeatTimeoutMs: 100 });
    const room = roomSession();
    const silent = await joinSilently(s, clientType === 'DISPLAY' ? display(room) : admin(room));
    expect((await silent.closed).code).toBe(1006);
    await expect.poll(() => s.gateway.connectionCount).toBe(0);
  });
});

describe('limit per participant and per administrator (QA-X02)', () => {
  it('a fast reconnection of the Controller does not reset the limit', async () => {
    const s = await start({ rateLimitPerSecond: 0.01, rateLimitBurst: 3 });
    const room = roomSession();
    const ana = await s.join(controller(room, 'Ana'));
    for (let i = 0; i < 3; i += 1) ana.send('room.snapshot.request', {});
    await ana.next('protocol.error', (m) => m.payload.code === 'RATE_LIMITED');
    ana.socket.terminate();
    await ana.closed;

    const again = await reconnect(s, ana.credential);
    const messageId = again.send('room.snapshot.request', {});
    const error = await again.next('protocol.error', (m) => m.payload.correlationId === messageId);
    expect(error.payload.code).toBe('RATE_LIMITED');
  });

  it('the connection that replaces the previous one inherits the same bucket', async () => {
    const s = await start({ rateLimitPerSecond: 0.01, rateLimitBurst: 3 });
    const room = roomSession();
    const ana = await s.join(controller(room, 'Ana'));
    ana.send('room.snapshot.request', {});
    ana.send('room.snapshot.request', {});
    await ana.next('room.snapshot');
    await ana.next('room.snapshot');

    const again = await reconnect(s, ana.credential);
    expect((await ana.closed).code).toBe(CLOSE_CODES.REPLACED);
    const messageId = again.send('room.snapshot.request', {});
    const error = await again.next('protocol.error', (m) => m.payload.correlationId === messageId);
    expect(error.payload.code).toBe('RATE_LIMITED');
  });

  it('the Admin has one bucket per room, inherited on reconnection', async () => {
    const s = await start({ rateLimitPerSecond: 0.01, rateLimitBurst: 2 });
    const roomA = roomSession();
    const identity = admin(roomA);
    const operator = await s.join(identity);
    operator.send('room.snapshot.request', {});
    operator.send('room.snapshot.request', {});
    await operator.next('protocol.error', (m) => m.payload.code === 'RATE_LIMITED');
    operator.socket.terminate();
    await operator.closed;

    const again = await s.join(identity);
    const limited = again.send('room.snapshot.request', {});
    expect(
      (await again.next('protocol.error', (m) => m.payload.correlationId === limited)).payload.code,
    ).toBe('RATE_LIMITED');

    // The same administrator in another room has a separate bucket.
    const elsewhere = await s.join({
      ...admin(roomSession()),
      hostUserId: identity.hostUserId,
    });
    elsewhere.send('room.snapshot.request', {});
    await elsewhere.next('room.snapshot', (m) => m.sequence >= 0);
  });

  it('the limit of one participant does not affect another in the same room', async () => {
    const s = await start({ rateLimitPerSecond: 0.01, rateLimitBurst: 2 });
    const room = roomSession();
    const ana = await s.join(controller(room, 'Ana'));
    const bia = await s.join(controller(room, 'Bia'));
    ana.send('room.snapshot.request', {});
    ana.send('room.snapshot.request', {});
    await ana.next('protocol.error', (m) => m.payload.code === 'RATE_LIMITED');
    bia.send('room.snapshot.request', {});
    expect((await bia.next('room.snapshot', (m) => m.sequence >= 0)).payload.self?.nickname).toBe(
      'Bia',
    );
  });
});

describe('origem no upgrade (docs/realtime-protocol.md §15)', () => {
  it('origin outside the list receives 403 before the upgrade', async () => {
    const s = await start();
    await expect(s.open({ origin: 'https://other-site.exemplo.com' })).rejects.toThrow(/403/);
    expect(s.gateway.connectionCount).toBe(0);
  });

  it('configured origin and absence of Origin proceed to authentication', async () => {
    const s = await start({ allowedOrigins: ['https://play.exemplo.com'] });
    const room = roomSession();
    const fromBrowser = await s.open({ origin: 'https://play.exemplo.com' });
    fromBrowser.send('connection.authenticate', {
      credential: s.credentials.issue(controller(room, 'Ana')),
    });
    await fromBrowser.next('room.snapshot');

    const withoutOrigin = await s.open();
    withoutOrigin.send('connection.authenticate', {
      credential: s.credentials.issue(display(room)),
    });
    await withoutOrigin.next('room.snapshot');
  });
});
