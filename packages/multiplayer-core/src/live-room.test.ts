import { describe, expect, it } from 'vitest';

import {
  CLOSE_CODES,
  parseServerMessage,
  type ClientMessage,
  type ServerMessage,
} from '@vuoo/contracts';
import type { UserId, ParticipantId, RoomId, RoomSessionId } from '@vuoo/domain';

import { LiveRoom } from './live-room.js';
import type {
  ConnectionIdentity,
  ExperienceCommandOutcome,
  ExperienceCommandPort,
  ExperienceCommandRequest,
  ExperiencePresencePort,
  ExperienceSnapshotSource,
  Outbox,
  PresenceChange,
  RoomContext,
  Scheduler,
} from './ports.js';

const ROOM = '0195f3a2-0000-7000-8000-000000000001' as RoomSessionId;
const OTHER_ROOM = '0195f3a2-0000-7000-8000-000000000002' as RoomSessionId;
const ANA = '0195f3a2-0000-7000-8000-0000000000aa' as ParticipantId;
const BIA = '0195f3a2-0000-7000-8000-0000000000bb' as ParticipantId;
const OWNER = '0195f3a2-0000-7000-8000-0000000000ad' as UserId;
const CONTEXT: RoomContext = {
  roomId: '0195f3a2-0000-7000-8000-0000000000c1' as RoomId,
  name: 'North Stand',
  status: 'OPEN',
  publicCode: 'ABC234',
  locale: 'en-GB',
  maxParticipants: 100,
  sessionSequenceNumber: 1,
};

/** Outbox that records the messages already validated by the server schema. */
class RecordingOutbox implements Outbox {
  readonly sent = new Map<string, ServerMessage[]>();
  readonly closed = new Map<string, number>();
  send(connectionId: string, data: string): void {
    const parsed = parseServerMessage(JSON.parse(data));
    if (!parsed.ok) throw new Error(`message outside the contract: ${data}`);
    const list = this.sent.get(connectionId) ?? [];
    list.push(parsed.message);
    this.sent.set(connectionId, list);
  }
  close(connectionId: string, code: number): void {
    this.closed.set(connectionId, code);
  }
  of(connectionId: string): ServerMessage[] {
    return this.sent.get(connectionId) ?? [];
  }
  types(connectionId: string): string[] {
    return this.of(connectionId).map((message) => message.type);
  }
}

/** Manual clock: tasks run when the test advances time. */
class ManualScheduler implements Scheduler {
  private time = Date.UTC(2026, 10, 6, 20);
  private tasks: { at: number; fn: () => void; cancelled: boolean }[] = [];
  now(): number {
    return this.time;
  }
  schedule(delayMs: number, fn: () => void): () => void {
    const task = { at: this.time + delayMs, fn, cancelled: false };
    this.tasks.push(task);
    return () => {
      task.cancelled = true;
    };
  }
  advance(ms: number): void {
    this.time += ms;
    const due = this.tasks.filter((task) => task.at <= this.time && !task.cancelled);
    this.tasks = this.tasks.filter((task) => !due.includes(task));
    for (const task of due) task.fn();
  }
}

let idCounter = 0;
const nextId = () => `0195f3a2-0000-7000-9000-${String(++idCounter).padStart(12, '0')}`;

function setup(
  roomSessionId = ROOM,
  extra: {
    experience?: ExperienceSnapshotSource;
    context?: RoomContext;
    commands?: ExperienceCommandPort;
    experiencePresence?: ExperiencePresencePort;
    dedupMaxEntries?: number;
  } = {},
) {
  const outbox = new RecordingOutbox();
  const scheduler = new ManualScheduler();
  const presence: PresenceChange[] = [];
  const left: ParticipantId[] = [];
  const idle = { count: 0 };
  const room = new LiveRoom({
    roomSessionId,
    room: extra.context ?? CONTEXT,
    outbox,
    scheduler,
    generateId: nextId,
    resumeWindowMs: 60_000,
    dedupWindowMs: 60_000,
    presence: {
      record: (change) => {
        presence.push(change);
        if (change.action === 'leave') left.push(change.participantId);
      },
    },
    ...(extra.experience ? { experience: extra.experience } : {}),
    ...(extra.commands ? { commands: extra.commands } : {}),
    ...(extra.experiencePresence ? { experiencePresence: extra.experiencePresence } : {}),
    ...(extra.dedupMaxEntries ? { dedupMaxEntries: extra.dedupMaxEntries } : {}),
    onIdle: () => {
      idle.count += 1;
    },
  });
  return { outbox, scheduler, room, left, idle, presence };
}

function snapshotsOf(outbox: RecordingOutbox, connectionId: string) {
  return outbox
    .of(connectionId)
    .flatMap((message) => (message.type === 'room.snapshot' ? [message] : []));
}

const display: ConnectionIdentity = { clientType: 'DISPLAY', roomSessionId: ROOM, room: CONTEXT };
const host: ConnectionIdentity = {
  clientType: 'HOST',
  roomSessionId: ROOM,
  room: CONTEXT,
  hostUserId: OWNER,
};
const controller = (participantId: ParticipantId, nickname: string): ConnectionIdentity => ({
  clientType: 'CONTROLLER',
  roomSessionId: ROOM,
  room: CONTEXT,
  participant: { participantId, nickname },
});

function command(
  type: ClientMessage['type'],
  payload: object = {},
  messageId = nextId(),
): ClientMessage {
  return { protocolVersion: 1, messageId, type, payload } as ClientMessage;
}

describe('LiveRoom — connection and snapshot', () => {
  it('sends connection.accepted and then room.snapshot', async () => {
    const { outbox, room } = setup();
    expect(await room.attach('d1', display)).toEqual({ ok: true });
    expect(outbox.types('d1')).toEqual(['connection.accepted', 'room.snapshot']);
  });

  it('Display receives all participants; Controller only itself (ADR-0009)', async () => {
    const { outbox, room } = setup();
    await room.attach('c1', controller(ANA, 'Ana'));
    await room.attach('c2', controller(BIA, 'Bia'));
    await room.attach('d1', display);

    const displaySnapshot = outbox.of('d1').find((m) => m.type === 'room.snapshot');
    const controllerSnapshot = outbox.of('c2').find((m) => m.type === 'room.snapshot');
    expect(
      displaySnapshot?.type === 'room.snapshot' && displaySnapshot.payload.participants,
    ).toHaveLength(2);
    expect(controllerSnapshot?.type === 'room.snapshot' && controllerSnapshot.payload).toEqual({
      room: { status: 'OPEN', locale: 'en-GB' },
      self: { participantId: BIA, nickname: 'Bia', presence: 'CONNECTED' },
      experience: null,
      viewer: { participantId: BIA, isHost: false },
    });
  });

  it('rejects HOST without an owner and CONTROLLER without a participant', async () => {
    const { room } = setup();
    expect(
      await room.attach('a', { clientType: 'HOST', roomSessionId: ROOM, room: CONTEXT }),
    ).toEqual({
      ok: false,
      code: 'UNAUTHENTICATED',
    });
    expect(
      await room.attach('c', { clientType: 'CONTROLLER', roomSessionId: ROOM, room: CONTEXT }),
    ).toEqual({ ok: false, code: 'UNAUTHENTICATED' });
  });

  it.each(['OPEN', 'CLOSED'] as const)(
    'the snapshot status comes from the room context read by the server (%s)',
    async (status) => {
      const { outbox, room } = setup(ROOM, { context: { ...CONTEXT, status } });
      await room.attach('d1', display);
      await room.attach('a1', host);
      await room.attach('c1', controller(ANA, 'Ana'));
      // Name and limit of the room go to Display and Host; the Controller receives only the state.
      for (const connectionId of ['d1', 'a1']) {
        expect(snapshotsOf(outbox, connectionId)[0]?.payload.room).toEqual({
          status,
          locale: CONTEXT.locale,
          name: CONTEXT.name,
          maxParticipants: CONTEXT.maxParticipants,
          publicCode: CONTEXT.publicCode,
        });
      }
      expect(snapshotsOf(outbox, 'c1')[0]?.payload.room).toEqual({
        status,
        locale: CONTEXT.locale,
      });
    },
  );

  it('Host receives control with the session data; Display and Controller do not (ADR-0002)', async () => {
    const { outbox, room } = setup();
    await room.attach('c1', controller(ANA, 'Ana'));
    await room.attach('c2', controller(BIA, 'Bia'));
    await room.detach('c2');
    await room.attach('a1', host);
    await room.attach('d1', display);

    expect(snapshotsOf(outbox, 'a1')[0]?.payload.control).toEqual({
      roomId: CONTEXT.roomId,
      roomSessionId: ROOM,
      sessionSequenceNumber: 1,
      publicCode: 'ABC234',
      maxParticipants: 100,
      connectedCount: 1,
    });
    expect(snapshotsOf(outbox, 'd1')[0]?.payload).not.toHaveProperty('control');
    expect(snapshotsOf(outbox, 'c1')[0]?.payload).not.toHaveProperty('control');
  });

  it('experience state: public for everyone, privateState only for the owner Controller', async () => {
    const experience: ExperienceSnapshotSource = {
      getPublic: () => ({ key: 'vuoo.sample', status: 'RUNNING', stateVersion: 2, state: {} }),
      getPrivate: (participantId) => ({ owner: participantId }),
    };
    const { outbox, room } = setup(ROOM, { experience });
    await room.attach('c1', controller(ANA, 'Ana'));
    await room.attach('c2', controller(BIA, 'Bia'));
    await room.attach('d1', display);
    await room.attach('a1', host);

    expect(snapshotsOf(outbox, 'c1')[0]?.payload.experience?.privateState).toEqual({ owner: ANA });
    expect(snapshotsOf(outbox, 'c2')[0]?.payload.experience?.privateState).toEqual({ owner: BIA });
    for (const connectionId of ['d1', 'a1']) {
      expect(snapshotsOf(outbox, connectionId)[0]?.payload.experience).toEqual({
        key: 'vuoo.sample',
        status: 'RUNNING',
        stateVersion: 2,
        state: {},
      });
    }
  });

  it('rejects an identity from another RoomSession', async () => {
    const { room } = setup();
    expect(
      await room.attach('x', { clientType: 'DISPLAY', roomSessionId: OTHER_ROOM, room: CONTEXT }),
    ).toEqual({
      ok: false,
      code: 'FORBIDDEN',
    });
  });

  it('presence events go to Display and Host, not to other Controllers', async () => {
    const { outbox, room } = setup();
    await room.attach('d1', display);
    await room.attach('a1', host);
    await room.attach('c1', controller(ANA, 'Ana'));
    await room.attach('c2', controller(BIA, 'Bia'));

    expect(outbox.types('d1')).toContain('room.participant.joined');
    expect(outbox.types('a1')).toContain('room.participant.joined');
    expect(outbox.types('c1')).not.toContain('room.participant.joined');
  });

  it('sequence grows with each event and the snapshot carries the current sequence', async () => {
    const { outbox, room } = setup();
    await room.attach('d1', display);
    await room.attach('c1', controller(ANA, 'Ana'));
    await room.attach('c2', controller(BIA, 'Bia'));
    await room.attach('d2', display);

    const sequences = outbox.of('d1').flatMap((m) => ('sequence' in m ? [m.sequence] : []));
    expect(sequences).toEqual([0, 1, 2]);
    const lateSnapshot = outbox.of('d2').find((m) => m.type === 'room.snapshot');
    expect(lateSnapshot && 'sequence' in lateSnapshot && lateSnapshot.sequence).toBe(2);
  });
});

describe('LiveRoom — presence and reconnection', () => {
  it('a disconnection yields DISCONNECTED; a reconnection within the window keeps the identity', async () => {
    const { outbox, scheduler, room } = setup();
    await room.attach('d1', display);
    await room.attach('c1', controller(ANA, 'Ana'));
    await room.detach('c1');
    scheduler.advance(59_000);
    await room.settled();

    expect(await room.attach('c1b', controller(ANA, 'Ana'))).toEqual({ ok: true });
    const accepted = outbox.of('c1b')[0];
    expect(accepted?.type === 'connection.accepted' && accepted.payload).toMatchObject({
      resumed: true,
      participant: { participantId: ANA },
    });
    expect(outbox.types('d1')).toEqual([
      'connection.accepted',
      'room.snapshot',
      'room.participant.joined',
      'room.participant.disconnected',
      'room.participant.reconnected',
    ]);

    scheduler.advance(10_000);

    await room.settled();
    expect(outbox.types('d1')).not.toContain('room.participant.expired');
  });

  it('expires after the window and refuses the return with SESSION_EXPIRED', async () => {
    const { outbox, scheduler, room } = setup();
    await room.attach('d1', display);
    await room.attach('c1', controller(ANA, 'Ana'));
    await room.detach('c1');
    scheduler.advance(60_000);
    await room.settled();

    expect(outbox.types('d1')).toContain('room.participant.expired');
    expect(await room.attach('c1b', controller(ANA, 'Ana'))).toEqual({
      ok: false,
      code: 'SESSION_EXPIRED',
    });
  });

  it('recreated LiveRoom: a participant that already connected returns as a return, not as an entry', async () => {
    const calls: string[] = [];
    const port: ExperiencePresencePort = {
      joined: (p) => calls.push(`joined:${p.nickname}`),
      reconnected: (p) => calls.push(`reconnected:${p.nickname}`),
      disconnected: () => calls.push('disconnected'),
      left: () => calls.push('left'),
      displayAttached: () => calls.push('display'),
    };
    const { outbox, room, presence } = setup(ROOM, { experiencePresence: port });
    await room.attach('d1', display);
    const returning: ConnectionIdentity = {
      ...controller(ANA, 'Ana'),
      participant: { participantId: ANA, nickname: 'Ana', returning: true },
    };
    expect(await room.attach('c1', returning)).toEqual({ ok: true });
    await room.attach('c2', controller(BIA, 'Bia'));

    const accepted = outbox.of('c1')[0];
    expect(accepted?.type === 'connection.accepted' && accepted.payload).toMatchObject({
      resumed: true,
      participant: { participantId: ANA, nickname: 'Ana' },
    });
    expect(outbox.types('c1')[1]).toBe('room.snapshot');
    const fresh = outbox.of('c2')[0];
    expect(fresh?.type === 'connection.accepted' && fresh.payload.resumed).toBe(false);
    expect(outbox.types('d1')).toEqual([
      'connection.accepted',
      'room.snapshot',
      'room.participant.reconnected',
      'room.participant.joined',
    ]);
    expect(presence.map((change) => change.action)).toEqual(['connect', 'connect']);
    expect(calls).toEqual(['display', 'reconnected:Ana', 'joined:Bia']);
  });

  it('a new connection with the same credential replaces the previous one', async () => {
    const { outbox, room } = setup();
    await room.attach('d1', display);
    await room.attach('c1', controller(ANA, 'Ana'));
    await room.attach('c1b', controller(ANA, 'Ana'));

    expect(outbox.closed.get('c1')).toBe(CLOSE_CODES.REPLACED);
    expect(room.connectionCount).toBe(2);
    await room.detach('c1'); // the transport close arrives later and does not affect the participant
    expect(outbox.types('d1')).not.toContain('room.participant.disconnected');
  });

  it('closeDisplays closes the Display connections only, so a replaced screen stops receiving the room (ADR-0008)', async () => {
    const { outbox, room } = setup();
    await room.attach('d1', display);
    await room.attach('c1', controller(ANA, 'Ana'));

    const before = outbox.types('d1').length;
    await room.closeDisplays();

    expect(outbox.closed.get('d1')).toBe(CLOSE_CODES.REPLACED);
    expect(outbox.closed.has('c1')).toBe(false);
    await room.attach('d2', display); // the newly paired screen connects afterwards
    await room.attach('c2', controller(BIA, 'Bia'));
    expect(outbox.types('d1')).toHaveLength(before);
    expect(outbox.types('d2')).toContain('room.snapshot');
  });

  it('records connection, drop, return and exit; the replacement records nothing', async () => {
    const { room, presence, scheduler } = setup();
    await room.attach('c1', controller(ANA, 'Ana'));
    await room.detach('c1');
    await room.attach('c1b', controller(ANA, 'Ana'));
    await room.attach('c1c', controller(ANA, 'Ana'));
    await room.handle('c1c', command('controller.leave'));

    const at = new Date(scheduler.now());
    expect(presence).toEqual([
      { roomSessionId: ROOM, participantId: ANA, action: 'connect', at },
      { roomSessionId: ROOM, participantId: ANA, action: 'disconnect', at },
      { roomSessionId: ROOM, participantId: ANA, action: 'connect', at },
      { roomSessionId: ROOM, participantId: ANA, action: 'leave', at },
    ]);
  });

  it('window expiry records expire at the deadline instant', async () => {
    const { room, presence, scheduler } = setup();
    await room.attach('c1', controller(ANA, 'Ana'));
    await room.detach('c1');
    const disconnectedAt = new Date(scheduler.now());
    scheduler.advance(60_000);
    await room.settled();

    expect(presence.map((change) => change.action)).toEqual(['connect', 'disconnect', 'expire']);
    expect(presence.at(-1)).toEqual({
      roomSessionId: ROOM,
      participantId: ANA,
      action: 'expire',
      at: new Date(disconnectedAt.getTime() + 60_000),
    });
  });

  it('reconnection within the window cancels the expiry; no expire is recorded', async () => {
    const { room, presence, scheduler } = setup();
    await room.attach('c1', controller(ANA, 'Ana'));
    await room.detach('c1');
    scheduler.advance(59_999);
    await room.settled();
    await room.attach('c1b', controller(ANA, 'Ana'));
    scheduler.advance(10_000);
    await room.settled();

    expect(presence.map((change) => change.action)).toEqual(['connect', 'disconnect', 'connect']);
  });

  it('shutdown records the drop of whoever was connected; closing the room does not', async () => {
    const shutdown = setup();
    await shutdown.room.attach('c1', controller(ANA, 'Ana'));
    await shutdown.room.close('shutdown');
    expect(shutdown.presence.map((change) => change.action)).toEqual(['connect', 'disconnect']);

    const closed = setup();
    await closed.room.attach('c1', controller(ANA, 'Ana'));
    await closed.room.close('closed');
    expect(closed.presence.map((change) => change.action)).toEqual(['connect']);
  });

  it('a failure to record presence goes to onError and does not prevent the entry', async () => {
    const outbox = new RecordingOutbox();
    const errors: unknown[] = [];
    const room = new LiveRoom({
      roomSessionId: ROOM,
      room: CONTEXT,
      outbox,
      scheduler: new ManualScheduler(),
      generateId: nextId,
      resumeWindowMs: 60_000,
      dedupWindowMs: 60_000,
      presence: {
        record: () => {
          throw new Error('banco fora');
        },
      },
      onError: (error) => errors.push(error),
    });
    await room.attach('d1', display);
    expect(await room.attach('c1', controller(ANA, 'Ana'))).toEqual({ ok: true });
    expect(outbox.types('d1')).toContain('room.participant.joined');
    expect(errors).toHaveLength(1);
  });

  it('an explicit exit confirms, closes the connection and notifies the Display', async () => {
    const { outbox, room, left } = setup();
    await room.attach('d1', display);
    await room.attach('c1', controller(ANA, 'Ana'));
    const leave = command('controller.leave');
    await room.handle('c1', leave);

    expect(outbox.of('c1').at(-1)).toMatchObject({
      type: 'command.ack',
      payload: { correlationId: leave.messageId },
    });
    expect(outbox.closed.get('c1')).toBe(CLOSE_CODES.LEFT);
    expect(outbox.types('d1')).toContain('room.participant.left');
    expect(left).toEqual([ANA]);
    expect(await room.attach('c1b', controller(ANA, 'Ana'))).toEqual({
      ok: false,
      code: 'SESSION_EXPIRED',
    });
  });
});

describe('LiveRoom — commands', () => {
  it('Display does not send participant or host commands (FORBIDDEN)', async () => {
    const { outbox, room } = setup();
    await room.attach('d1', display);
    await room.handle(
      'd1',
      command('controller.command', { command: 'sample.move.make', data: {} }),
    );
    await room.handle('d1', command('host.command', { command: 'sample.round.reset', data: {} }));

    const errors = outbox
      .of('d1')
      .flatMap((m) => (m.type === 'protocol.error' ? [m.payload.code] : []));
    expect(errors).toEqual(['FORBIDDEN', 'FORBIDDEN']);
  });

  it('a repeated command with the same messageId gets the same response (deduplication)', async () => {
    const { outbox, room } = setup();
    await room.attach('c1', controller(ANA, 'Ana'));
    const message = command('controller.command', { command: 'sample.move.make', data: {} });
    await room.handle('c1', message);
    await room.handle('c1', message);

    const [first, second] = outbox.of('c1').slice(-2);
    expect(first).toEqual(second);
    expect(first).toMatchObject({
      payload: { correlationId: message.messageId, code: 'EXPERIENCE_NOT_READY' },
    });
  });

  it('a snapshot request returns a new snapshot', async () => {
    const { outbox, room } = setup();
    await room.attach('d1', display);
    await room.handle('d1', command('room.snapshot.request'));
    expect(outbox.types('d1').filter((type) => type === 'room.snapshot')).toHaveLength(2);
  });

  it('a snapshot requested after events carries the sequence of the last one, and the following ones are higher', async () => {
    const { outbox, room } = setup();
    await room.attach('c1', controller(ANA, 'Ana'));
    await room.attach('d1', display);
    await room.attach('c2', controller(BIA, 'Bia'));
    await room.detach('c2');
    const lastEvent = outbox.of('d1').at(-1);
    const lastSequence = lastEvent && 'sequence' in lastEvent ? lastEvent.sequence : -1;
    expect(lastSequence).toBeGreaterThan(0);

    // The Controller does not receive presence events: for it, the sequence jumps.
    await room.handle('c1', command('room.snapshot.request'));
    const snapshot = snapshotsOf(outbox, 'c1').at(-1);
    expect(snapshot?.sequence).toBe(lastSequence);

    await room.attach(
      'c3',
      controller('0195f3a2-0000-7000-8000-0000000000cc' as ParticipantId, 'Caio'),
    );
    const next = outbox.of('d1').at(-1);
    expect(next && 'sequence' in next ? next.sequence : -1).toBeGreaterThan(lastSequence);
  });

  it('an unexpected failure becomes INTERNAL_ERROR and the room keeps processing', async () => {
    const outbox = new RecordingOutbox();
    let failNextSnapshot = false;
    const flaky: Outbox = {
      send(connectionId, data) {
        if (failNextSnapshot && data.includes('"room.snapshot"')) {
          failNextSnapshot = false;
          throw new Error('falha simulada');
        }
        outbox.send(connectionId, data);
      },
      close: (connectionId, code) => {
        outbox.close(connectionId, code);
      },
    };
    const errors: unknown[] = [];
    const room = new LiveRoom({
      roomSessionId: ROOM,
      room: CONTEXT,
      outbox: flaky,
      scheduler: new ManualScheduler(),
      generateId: nextId,
      resumeWindowMs: 60_000,
      dedupWindowMs: 60_000,
      onError: (error) => errors.push(error),
    });
    await room.attach('d1', display);

    failNextSnapshot = true;
    await room.handle('d1', command('room.snapshot.request'));
    await room.handle('d1', command('room.snapshot.request'));

    expect(errors).toHaveLength(1);
    expect(outbox.types('d1').slice(-2)).toEqual(['protocol.error', 'room.snapshot']);
  });
});

describe('LiveRoom — closing', () => {
  it('notifies everyone with room.closed and closes the connections', async () => {
    const { outbox, room } = setup();
    await room.attach('d1', display);
    await room.attach('c1', controller(ANA, 'Ana'));
    await room.close('closed');

    expect(outbox.types('c1').at(-1)).toBe('room.closed');
    expect(outbox.closed.get('d1')).toBe(CLOSE_CODES.ROOM_CLOSED);
    expect(await room.attach('d2', display)).toEqual({ ok: false, code: 'ROOM_NOT_OPEN' });
  });
});

describe('LiveRoom — idle room', () => {
  it('notifies when the last connection without a pending participant leaves', async () => {
    const { room, idle } = setup();
    await room.attach('d1', display);
    await room.attach('a1', host);
    await room.detach('d1');
    expect(idle.count).toBe(0);
    await room.detach('a1');
    expect(idle.count).toBe(1);
    expect(room.isIdle).toBe(true);
  });

  it('a disconnected participant keeps the room until it expires', async () => {
    const { room, idle, scheduler } = setup();
    await room.attach('c1', controller(ANA, 'Ana'));
    await room.detach('c1');
    expect(idle.count).toBe(0);
    expect(room.isIdle).toBe(false);
    scheduler.advance(60_000);
    await room.settled();
    expect(idle.count).toBe(1);
  });

  it('whoever left or expired vanishes from later snapshots and cannot come back (ADR-0012)', async () => {
    const { outbox, room, scheduler } = setup();
    await room.attach('c1', controller(ANA, 'Ana'));
    await room.attach('c2', controller(BIA, 'Bia'));
    await room.attach('d1', display);
    await room.handle('c1', command('controller.leave'));
    await room.detach('c2');
    scheduler.advance(60_000);
    await room.settled();

    await room.attach('d2', display);
    const [snapshot] = snapshotsOf(outbox, 'd2');
    expect(snapshot?.payload.participants).toEqual([]);
    expect(JSON.stringify(outbox.of('d2'))).not.toContain('Ana');
    expect(JSON.stringify(outbox.of('d2'))).not.toContain('Bia');

    expect(await room.attach('c1b', controller(ANA, 'Ana'))).toEqual({
      ok: false,
      code: 'SESSION_EXPIRED',
    });
    expect(await room.attach('c2b', controller(BIA, 'Bia'))).toEqual({
      ok: false,
      code: 'SESSION_EXPIRED',
    });
  });

  it('explicit exit of the last participant leaves the room idle', async () => {
    const { room, idle } = setup();
    await room.attach('c1', controller(ANA, 'Ana'));
    await room.handle('c1', command('controller.leave'));
    expect(idle.count).toBe(1);
  });

  it('a closed room does not notify', async () => {
    const { room, idle } = setup();
    await room.attach('d1', display);
    await room.close('closed');
    await room.detach('d1');
    expect(idle.count).toBe(0);
  });
});

/** Fake command port: each call stays pending until the test resolves it. */
class DeferredCommands implements ExperienceCommandPort {
  readonly calls: {
    request: ExperienceCommandRequest;
    finish: (outcome?: ExperienceCommandOutcome) => void;
  }[] = [];
  execute(request: ExperienceCommandRequest): Promise<ExperienceCommandOutcome> {
    return new Promise((resolve) => {
      this.calls.push({
        request,
        finish: (outcome = { ok: true }) => {
          resolve(outcome);
        },
      });
    });
  }
}

/** Port that answers immediately, counting the executions. */
function countingCommands(
  behaviour: (request: ExperienceCommandRequest) => ExperienceCommandOutcome = () => ({ ok: true }),
) {
  const executed: ExperienceCommandRequest[] = [];
  const port: ExperienceCommandPort = {
    execute: (request) => {
      executed.push(request);
      return Promise.resolve(behaviour(request));
    },
  };
  return { port, executed };
}

/** Responses (ACK or error) correlated to a messageId. */
function responsesTo(outbox: RecordingOutbox, connectionId: string, messageId: string) {
  return outbox
    .of(connectionId)
    .filter(
      (m) =>
        (m.type === 'command.ack' || m.type === 'protocol.error') &&
        m.payload.correlationId === messageId,
    );
}

const bet = (messageId?: string) =>
  command('controller.command', { command: 'sample.move.make', data: { amount: 1 } }, messageId);
const reset = (messageId?: string) =>
  command('host.command', { command: 'sample.round.reset', data: {} }, messageId);

describe('LiveRoom — ACK and error', () => {
  it('a command accepted by the experience gets command.ack with the actor defined by the server', async () => {
    const { port, executed } = countingCommands();
    const { outbox, room } = setup(ROOM, { commands: port });
    await room.attach('c1', controller(ANA, 'Ana'));
    await room.attach('a1', host);
    const fromAna = bet();
    const fromHost = reset();
    await room.handle('c1', fromAna);
    await room.handle('a1', fromHost);

    expect(responsesTo(outbox, 'c1', fromAna.messageId).map((m) => m.type)).toEqual([
      'command.ack',
    ]);
    expect(responsesTo(outbox, 'a1', fromHost.messageId).map((m) => m.type)).toEqual([
      'command.ack',
    ]);
    expect(executed.map((request) => request.sender)).toEqual([
      { participantId: ANA, isHost: false },
      { participantId: null, isHost: true },
    ]);
  });

  it('a Controller of the owner sends with host rights; a Controller cannot use host.command (ADR-0008)', async () => {
    const { port, executed } = countingCommands();
    const { outbox, room } = setup(ROOM, { commands: port });
    await room.attach('c1', {
      ...controller(ANA, 'Ana'),
      participant: { participantId: ANA, nickname: 'Ana', isHost: true },
    });
    await room.attach('c2', controller(BIA, 'Bia'));
    const fromOwner = reset();
    await room.handle(
      'c1',
      command(
        'controller.command',
        { command: 'sample.round.reset', data: {} },
        fromOwner.messageId,
      ),
    );
    const viaHostMessage = reset();
    await room.handle('c2', viaHostMessage);
    const ownerViaHostMessage = reset();
    await room.handle('c1', ownerViaHostMessage);

    expect(executed.map((request) => request.sender)).toEqual([
      { participantId: ANA, isHost: true },
    ]);
    expect(responsesTo(outbox, 'c2', viaHostMessage.messageId)).toMatchObject([
      { type: 'protocol.error', payload: { code: 'FORBIDDEN' } },
    ]);
    expect(responsesTo(outbox, 'c1', ownerViaHostMessage.messageId)).toMatchObject([
      { type: 'protocol.error', payload: { code: 'FORBIDDEN' } },
    ]);
  });

  it('an experience refusal becomes protocol.error with the code and the same correlationId', async () => {
    const { port } = countingCommands(() => ({ ok: false, code: 'COMMAND_NOT_ALLOWED' }));
    const { outbox, room } = setup(ROOM, { commands: port });
    await room.attach('c1', controller(ANA, 'Ana'));
    const message = bet();
    await room.handle('c1', message);
    expect(responsesTo(outbox, 'c1', message.messageId)).toMatchObject([
      { type: 'protocol.error', payload: { code: 'COMMAND_NOT_ALLOWED' } },
    ]);
  });
});

describe('LiveRoom — deduplication (QA-P07)', () => {
  it('a Controller resend after reconnection gets the identical response without executing again', async () => {
    const { port, executed } = countingCommands();
    const { outbox, room } = setup(ROOM, { commands: port });
    await room.attach('c1', controller(ANA, 'Ana'));
    const message = bet();
    await room.handle('c1', message);
    await room.detach('c1');
    await room.attach('c1b', controller(ANA, 'Ana'));
    await room.handle('c1b', message);

    expect(executed).toHaveLength(1);
    expect(responsesTo(outbox, 'c1b', message.messageId)).toEqual(
      responsesTo(outbox, 'c1', message.messageId),
    );
  });

  it('a Host resend over another connection of the same owner gets the identical response', async () => {
    const { port, executed } = countingCommands();
    const { outbox, room } = setup(ROOM, { commands: port });
    await room.attach('a1', host);
    const message = reset();
    await room.handle('a1', message);
    await room.detach('a1');
    await room.attach('a2', host);
    await room.handle('a2', message);

    expect(executed).toHaveLength(1);
    expect(responsesTo(outbox, 'a2', message.messageId)).toEqual(
      responsesTo(outbox, 'a1', message.messageId),
    );
  });

  it('the same messageId from another participant is not confused', async () => {
    const { port, executed } = countingCommands();
    const { room } = setup(ROOM, { commands: port });
    await room.attach('c1', controller(ANA, 'Ana'));
    await room.attach('c2', controller(BIA, 'Bia'));
    const message = bet();
    await room.handle('c1', message);
    await room.handle('c2', message);
    expect(executed.map((request) => request.sender)).toEqual([
      { participantId: ANA, isHost: false },
      { participantId: BIA, isHost: false },
    ]);
  });

  it('after the 60 s window the same messageId is processed again', async () => {
    const { port, executed } = countingCommands();
    const { room, scheduler } = setup(ROOM, { commands: port });
    await room.attach('c1', controller(ANA, 'Ana'));
    const message = bet();
    await room.handle('c1', message);
    scheduler.advance(59_999);
    await room.handle('c1', message);
    expect(executed).toHaveLength(1);

    scheduler.advance(1);
    await room.handle('c1', message);
    expect(executed).toHaveLength(2);
  });

  it('INTERNAL_ERROR is not remembered: the resend is processed again', async () => {
    let attempts = 0;
    const port: ExperienceCommandPort = {
      execute: () => {
        attempts += 1;
        return attempts === 1
          ? Promise.reject(new Error('falha simulada'))
          : Promise.resolve({ ok: true });
      },
    };
    const { outbox, room } = setup(ROOM, { commands: port });
    await room.attach('c1', controller(ANA, 'Ana'));
    const message = bet();
    await room.handle('c1', message);
    await room.handle('c1', message);

    const responses = responsesTo(outbox, 'c1', message.messageId);
    expect(responses.map((m) => m.type)).toEqual(['protocol.error', 'command.ack']);
    expect(responses[0]).toMatchObject({ payload: { code: 'INTERNAL_ERROR' } });
  });

  it('the per-room cap discards the oldest response', async () => {
    const { port, executed } = countingCommands();
    const { room } = setup(ROOM, { commands: port, dedupMaxEntries: 2 });
    await room.attach('c1', controller(ANA, 'Ana'));
    const [first, second, third] = [bet(), bet(), bet()];
    for (const message of [first, second, third]) await room.handle('c1', message);
    await room.handle('c1', third);
    expect(executed).toHaveLength(3);
    await room.handle('c1', first);
    expect(executed).toHaveLength(4);
  });
});

describe('LiveRoom — serialization (QA-I07)', () => {
  it('concurrent commands run in arrival order, without interleaving with others or with attach and detach', async () => {
    const commands = new DeferredCommands();
    const { outbox, room } = setup(ROOM, { commands });
    await room.attach('c1', controller(ANA, 'Ana'));
    await room.attach('c2', controller(BIA, 'Bia'));
    await room.attach('a1', host);

    const fromAna = bet();
    const fromBia = bet();
    const fromHost = reset();
    const all = Promise.all([
      room.handle('c1', fromAna),
      room.handle('c2', fromBia),
      room.attach('d1', display),
      room.detach('c1'),
      room.handle('a1', fromHost),
    ]);

    // While Ana's command is pending, nothing else runs in the room.
    await expect.poll(() => commands.calls.length).toBe(1);
    await flush();
    expect(commands.calls).toHaveLength(1);
    expect(outbox.types('d1')).toEqual([]);

    commands.calls[0]?.finish();
    await expect.poll(() => commands.calls.length).toBe(2);
    expect(commands.calls[1]?.request.commandId).toBe(fromBia.messageId);
    expect(outbox.types('d1')).toEqual([]);

    commands.calls[1]?.finish();
    await expect.poll(() => commands.calls.length).toBe(3);
    // attach and detach ran between Bia's command and the Host's, in the order they arrived.
    expect(outbox.types('d1')).toEqual([
      'connection.accepted',
      'room.snapshot',
      'room.participant.disconnected',
    ]);
    expect(commands.calls[2]?.request.commandId).toBe(fromHost.messageId);
    commands.calls[2]?.finish();
    await all;

    expect(responsesTo(outbox, 'c1', fromAna.messageId).map((m) => m.type)).toEqual([
      'command.ack',
    ]);
    expect(responsesTo(outbox, 'a1', fromHost.messageId).map((m) => m.type)).toEqual([
      'command.ack',
    ]);
  });

  it('expiry and closing wait for the command in progress', async () => {
    const commands = new DeferredCommands();
    const { outbox, room, scheduler } = setup(ROOM, { commands });
    await room.attach('d1', display);
    await room.attach('c1', controller(ANA, 'Ana'));
    await room.attach('c2', controller(BIA, 'Bia'));
    await room.detach('c2');

    const pending = room.handle('c1', bet());
    await expect.poll(() => commands.calls.length).toBe(1);
    scheduler.advance(60_000);
    const closing = room.close('closed');
    await flush();
    expect(outbox.types('d1')).not.toContain('room.participant.expired');
    expect(outbox.types('d1')).not.toContain('room.closed');

    commands.calls[0]?.finish();
    await Promise.all([pending, closing]);
    expect(outbox.types('d1').slice(-2)).toEqual(['room.participant.expired', 'room.closed']);
  });

  it('an exception in a command of one room does not affect another', async () => {
    const failing: ExperienceCommandPort = {
      execute: () => Promise.reject(new Error('falha simulada')),
    };
    const { port, executed } = countingCommands();
    const roomA = setup(ROOM, { commands: failing });
    const roomB = setup(OTHER_ROOM, { commands: port });
    await roomA.room.attach('c1', controller(ANA, 'Ana'));
    await roomB.room.attach('c9', { ...controller(BIA, 'Bia'), roomSessionId: OTHER_ROOM });

    const inA = bet();
    const inB = bet();
    await Promise.all([roomA.room.handle('c1', inA), roomB.room.handle('c9', inB)]);
    expect(responsesTo(roomA.outbox, 'c1', inA.messageId)).toMatchObject([
      { payload: { code: 'INTERNAL_ERROR' } },
    ]);
    expect(responsesTo(roomB.outbox, 'c9', inB.messageId).map((m) => m.type)).toEqual([
      'command.ack',
    ]);
    expect(executed).toHaveLength(1);

    // Room A keeps accepting commands after the exception.
    await roomA.room.handle('c1', command('room.snapshot.request'));
    expect(roomA.outbox.types('c1').at(-1)).toBe('room.snapshot');
  });

  it('a room with an attach in the queue is not reported as idle', async () => {
    const { room, idle } = setup();
    await room.attach('d1', display);
    const detaching = room.detach('d1');
    const attaching = room.attach('d2', display);
    await detaching;
    expect(idle.count).toBe(0);
    expect(await attaching).toEqual({ ok: true });
    expect(room.isIdle).toBe(false);
  });
});

/** Lets the pending microtasks run. */
async function flush(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

describe('LiveRoom — idle room and Host deduplication', () => {
  it('a remembered Host response keeps the room until the window ends', async () => {
    const { room, idle, scheduler } = setup();
    await room.attach('a1', host);
    await room.handle('a1', command('host.command', { command: 'sample.round.reset', data: {} }));
    await room.detach('a1');
    expect(idle.count).toBe(0);
    expect(room.isIdle).toBe(false);

    scheduler.advance(60_000);
    await room.settled();
    expect(idle.count).toBe(1);
    expect(room.isIdle).toBe(true);
  });
});

describe('LiveRoom — experience publication (ADR-0007)', () => {
  async function connected() {
    const ctx = setup();
    await ctx.room.attach('d1', display);
    await ctx.room.attach('a1', host);
    await ctx.room.attach('c1', controller(ANA, 'Ana'));
    await ctx.room.attach('c2', controller(BIA, 'Bia'));
    return ctx;
  }

  const experienceMessages = (outbox: RecordingOutbox, connectionId: string) =>
    outbox.of(connectionId).filter((message) => message.type.startsWith('experience.'));

  it('event and public state go to Display, Host and every Controller, with eventId and sequence', async () => {
    const { outbox, room } = await connected();
    room.publishExperienceEvent('vuoo.probe', { type: 'probe.rolled', payload: { value: 4 } });
    room.publishExperienceState('vuoo.probe', { stateVersion: 1, state: { round: 1 } });
    for (const connectionId of ['d1', 'a1', 'c1', 'c2']) {
      const [event, state] = experienceMessages(outbox, connectionId);
      expect(event, connectionId).toMatchObject({
        type: 'experience.event',
        roomSessionId: ROOM,
        payload: { key: 'vuoo.probe', event: { type: 'probe.rolled', payload: { value: 4 } } },
      });
      expect(state, connectionId).toMatchObject({
        type: 'experience.state.updated',
        payload: { key: 'vuoo.probe', stateVersion: 1, state: { round: 1 } },
      });
      if (event?.type === 'experience.event' && state?.type === 'experience.state.updated') {
        expect(state.sequence).toBe(event.sequence + 1);
      }
    }
    // The same envelope (same eventId) for everyone: serialized once (docs/stack.md §7).
    const eventIds = ['d1', 'a1', 'c1', 'c2'].map((id) => {
      const message = experienceMessages(outbox, id)[0];
      return message?.type === 'experience.event' ? message.payload.event.eventId : undefined;
    });
    expect(new Set(eventIds).size).toBe(1);
  });

  it('private state goes only to the Controller of the owner participant (05 §7)', async () => {
    const { outbox, room } = await connected();
    expect(
      room.publishParticipantState('vuoo.probe', ANA, { stateVersion: 2, state: { balance: 200 } }),
    ).toBe(true);
    expect(experienceMessages(outbox, 'c1')).toEqual([
      expect.objectContaining({
        type: 'experience.participant_state.updated',
        payload: { key: 'vuoo.probe', stateVersion: 2, state: { balance: 200 } },
      }),
    ]);
    for (const connectionId of ['d1', 'a1', 'c2']) {
      expect(experienceMessages(outbox, connectionId), connectionId).toEqual([]);
    }
  });

  it('refuses private state of a participant that is not in the room, sending nothing', async () => {
    const { outbox, room } = await connected();
    const stranger = '0195f3a2-0000-7000-8000-0000000000ff';
    expect(
      room.publishParticipantState('vuoo.probe', stranger, { stateVersion: 1, state: {} }),
    ).toBe(false);
    for (const connectionId of ['d1', 'a1', 'c1', 'c2']) {
      expect(experienceMessages(outbox, connectionId)).toEqual([]);
    }
  });

  it('does not reach another room nor go out after closing', async () => {
    const { outbox, room } = await connected();
    const other = setup(OTHER_ROOM);
    await other.room.attach('d9', { ...display, roomSessionId: OTHER_ROOM });
    room.publishExperienceEvent('vuoo.probe', { type: 'probe.rolled', payload: {} });
    expect(experienceMessages(other.outbox, 'd9')).toEqual([]);

    await room.close('closed');
    const before = outbox.of('d1').length;
    room.publishExperienceEvent('vuoo.probe', { type: 'probe.rolled', payload: {} });
    room.publishExperienceState('vuoo.probe', { stateVersion: 3, state: {} });
    expect(room.publishParticipantState('vuoo.probe', ANA, { stateVersion: 4, state: {} })).toBe(
      true,
    );
    expect(outbox.of('d1').length).toBe(before);
  });

  it('lifecycle notice goes to all connections, with the room sequence, and does not go out after closing', async () => {
    const { outbox, room } = await connected();
    room.publishExperienceLifecycle('experience.ready', 'vuoo.probe', 'READY');
    room.publishExperienceLifecycle('experience.started', 'vuoo.probe', 'RUNNING');
    for (const connectionId of ['d1', 'a1', 'c1', 'c2']) {
      const [ready, started] = experienceMessages(outbox, connectionId);
      expect(ready, connectionId).toMatchObject({
        type: 'experience.ready',
        payload: { key: 'vuoo.probe', status: 'READY' },
      });
      expect(started, connectionId).toMatchObject({
        type: 'experience.started',
        payload: { key: 'vuoo.probe', status: 'RUNNING' },
      });
      if (ready && started && 'sequence' in ready && 'sequence' in started) {
        expect(started.sequence).toBe(ready.sequence + 1);
      }
    }
    await room.close('closed');
    const before = outbox.of('d1').length;
    room.publishExperienceLifecycle('experience.stopped', 'vuoo.probe', 'STOPPED');
    expect(outbox.of('d1').length).toBe(before);
  });

  it('the INITIALIZE list holds only those who can still play: connected or in the resume window', async () => {
    const { room, scheduler } = await connected();
    expect(room.experienceParticipants()).toEqual([
      { participantId: ANA, nickname: 'Ana' },
      { participantId: BIA, nickname: 'Bia' },
    ]);
    await room.detach('c2');
    expect(room.experienceParticipants().map((p) => p.participantId)).toEqual([ANA, BIA]);
    scheduler.advance(60_001);
    await room.settled();
    expect(room.experienceParticipants().map((p) => p.participantId)).toEqual([ANA]);
    await room.handle('c1', command('controller.leave'));
    expect(room.experienceParticipants()).toEqual([]);
  });

  it('publishing during a command does not wait for the room queue (no deadlock)', async () => {
    const holder: { room?: LiveRoom } = {};
    const port: ExperienceCommandPort = {
      execute: () => {
        holder.room?.publishExperienceEvent('vuoo.probe', { type: 'probe.rolled', payload: {} });
        return Promise.resolve({ ok: true });
      },
    };
    const { outbox, room } = setup(ROOM, { commands: port });
    holder.room = room;
    await room.attach('c1', controller(ANA, 'Ana'));
    const message = command('controller.command', { command: 'probe.roll', data: {} });
    await room.handle('c1', message);
    // The event goes out before the ACK of the command that generated it.
    expect(outbox.types('c1').slice(-2)).toEqual(['experience.event', 'command.ack']);
  });
});

describe('LiveRoom — presence notified to the experience', () => {
  function recordingPresence() {
    const calls: string[] = [];
    const port: ExperiencePresencePort = {
      joined: (p) => calls.push(`joined:${p.nickname}`),
      reconnected: (p) => calls.push(`reconnected:${p.nickname}`),
      disconnected: (id) => calls.push(`disconnected:${id === ANA ? 'Ana' : 'Bia'}`),
      left: (id) => calls.push(`left:${id === ANA ? 'Ana' : 'Bia'}`),
      displayAttached: () => calls.push('display'),
    };
    return { calls, port };
  }

  it('tells the experience every time a Display attaches, and nothing for other clients (ADR-0008)', async () => {
    const { calls, port } = recordingPresence();
    const { room } = setup(ROOM, { experiencePresence: port });
    await room.attach('a1', host);
    await room.attach('d1', display);
    await room.detach('d1');
    await room.attach('d2', display);
    expect(calls).toEqual(['display', 'display']);
  });

  it('notifies join, drop, return, exit and expiry; a connection replacement is not notified', async () => {
    const { calls, port } = recordingPresence();
    const { room, scheduler } = setup(ROOM, { experiencePresence: port });
    await room.attach('d1', display);
    await room.attach('c1', controller(ANA, 'Ana'));
    await room.attach('c2', controller(BIA, 'Bia'));
    await room.attach('c1b', controller(ANA, 'Ana'));
    await room.detach('c1b');
    await room.attach('c1c', controller(ANA, 'Ana'));
    await room.handle('c1c', command('controller.leave'));
    await room.detach('c2');
    scheduler.advance(60_000);
    await room.settled();

    expect(calls).toEqual([
      'display',
      'joined:Ana',
      'joined:Bia',
      'disconnected:Ana',
      'reconnected:Ana',
      'left:Ana',
      'disconnected:Bia',
      'left:Bia',
    ]);
  });

  it('a port failure goes to onError and does not bring the room down; after closing nothing is notified', async () => {
    const errors: unknown[] = [];
    const calls: string[] = [];
    const room = new LiveRoom({
      roomSessionId: ROOM,
      room: CONTEXT,
      outbox: new RecordingOutbox(),
      scheduler: new ManualScheduler(),
      generateId: nextId,
      resumeWindowMs: 60_000,
      dedupWindowMs: 60_000,
      onError: (error) => errors.push(error),
      experiencePresence: {
        joined: () => {
          throw new Error('falha');
        },
        reconnected: () => calls.push('reconnected'),
        disconnected: () => calls.push('disconnected'),
        left: () => calls.push('left'),
        displayAttached: () => calls.push('display'),
      },
    });
    expect(await room.attach('c1', controller(ANA, 'Ana'))).toEqual({ ok: true });
    expect(errors).toHaveLength(1);
    await room.close('closed');
    await room.detach('c1');
    expect(calls).toEqual([]);
  });
});
