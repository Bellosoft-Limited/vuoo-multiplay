import { randomUUID } from 'node:crypto';

import type { RoomSessionId } from '@vuoo/domain';
import type { LiveRoom } from '@vuoo/multiplayer-core';
import { stacklesPublicStateSchema } from '@vuoo/stackles';
import { afterEach, describe, expect, it } from 'vitest';

import { experienceRegistry } from '../experiences.js';
import {
  admin,
  controller,
  display,
  roomContext,
  roomSession,
  startTestServer,
  type TestServer,
} from '../realtime/test-support.js';
import { createExperienceSessions, type ExperienceSessions } from './sessions.js';

/**
 * Stackles loaded by the Runtime from the server registry, over real WebSockets: the host starts the
 * level (a host action, ADR-0008), a phone sends button intentions, and the Display receives the simulated world. The 60 Hz loop
 * runs on real timers here, so every test disposes the session.
 */
let server: TestServer | undefined;
let sessions: ExperienceSessions | undefined;
afterEach(async () => {
  await sessions?.disposeAll();
  await server?.stop();
  server = undefined;
  sessions = undefined;
});

async function setup() {
  const errors: unknown[] = [];
  const bound: { gateway?: { liveRoom(id: RoomSessionId): LiveRoom | undefined } } = {};
  sessions = createExperienceSessions({
    registry: experienceRegistry,
    rooms: (roomSessionId) => bound.gateway?.liveRoom(roomSessionId),
    generateId: randomUUID,
    onError: (error) => errors.push(error),
  });
  server = await startTestServer({}, undefined, { experiences: sessions });
  bound.gateway = server.gateway;
  return { server, experiences: sessions, errors };
}

async function startStackles(experiences: ExperienceSessions, session: RoomSessionId) {
  const loaded = await experiences.load({
    roomSessionId: session,
    roomId: roomContext(session).roomId,
    key: 'vuoo.stackles',
    configuration: {},
    locale: 'pt-BR',
    participants: [],
  });
  if (!loaded.ok) throw new Error(loaded.code);
  await loaded.instance.start();
  return loaded.instance;
}

const stateOf = (message: { payload: { state: unknown } }) =>
  stacklesPublicStateSchema.parse(message.payload.state);

describe('Stackles through the Runtime and realtime', () => {
  it('is loaded from the server registry with its default configuration', async () => {
    const { server, experiences } = await setup();
    const session = roomSession();
    await startStackles(experiences, session);
    const screen = await server.join(display(session));
    expect(screen.first('room.snapshot').payload.experience).toMatchObject({
      key: 'vuoo.stackles',
      status: 'RUNNING',
      configuration: { playersOnStage: 8 },
      state: { phase: 'lobby', level: 0 },
    });
  });

  it('plays a level: the host starts it, a phone sends buttons, the Display sees the world move', async () => {
    const { server, experiences, errors } = await setup();
    const session = roomSession();
    await startStackles(experiences, session);
    const screen = await server.join(display(session));
    const ana = await server.join(controller(session, 'Ana'));
    const operator = await server.join(admin(session));

    const startId = operator.send('host.command', { command: 'stackles.level.start', data: {} });
    await operator.next('command.ack', (m) => m.payload.correlationId === startId);
    const started = await screen.next(
      'experience.state.updated',
      (m) => stateOf(m).phase === 'playing',
    );
    const before = stateOf(started).bodies.find((body) => body.id === 1);
    expect(before).toBeDefined();
    expect(stateOf(started).bodies.some((body) => body.id >= 100)).toBe(true);

    const pressId = ana.send('controller.command', {
      command: 'stackles.input.set',
      data: { buttons: 2, seq: 1 },
    });
    await ana.next('command.ack', (m) => m.payload.correlationId === pressId);
    const moved = await screen.next('experience.state.updated', (m) => {
      const body = stateOf(m).bodies.find((candidate) => candidate.id === 1);
      return (body?.x ?? 0) > (before?.x ?? 0) + 16;
    });
    expect(stateOf(moved).bodies.find((body) => body.id === 1)?.d).toBe(1);

    // Ana's own number reaches only her phone.
    const own = ana.received
      .filter((m) => m.type === 'experience.participant_state.updated')
      .at(-1);
    expect(own?.payload).toMatchObject({ state: { n: 1 } });
    expect(screen.types()).not.toContain('experience.participant_state.updated');
    expect(errors).toEqual([]);
  });

  it('refuses host commands from a phone without host rights and forged positions in an input', async () => {
    const { server, experiences } = await setup();
    const session = roomSession();
    await startStackles(experiences, session);
    const ana = await server.join(controller(session, 'Ana'));

    const hostOnly = ana.send('controller.command', { command: 'stackles.level.start', data: {} });
    const forbidden = await ana.next('protocol.error', (m) => m.payload.correlationId === hostOnly);
    expect(forbidden.payload.code).toBe('FORBIDDEN');

    const forged = ana.send('controller.command', {
      command: 'stackles.input.set',
      data: { buttons: 2, seq: 1, x: 40, y: 2 },
    });
    const invalid = await ana.next('protocol.error', (m) => m.payload.correlationId === forged);
    expect(invalid.payload.code).toBe('INVALID_EXPERIENCE_COMMAND');
  });

  it('keeps a phone that presses and releases at 10 commands per second within the rate limit', async () => {
    const { server, experiences, errors } = await setup();
    const session = roomSession();
    await startStackles(experiences, session);
    const ana = await server.join(controller(session, 'Ana'));
    const operator = await server.join(admin(session));
    const startId = operator.send('host.command', { command: 'stackles.level.start', data: {} });
    await operator.next('command.ack', (m) => m.payload.correlationId === startId);

    const ids: string[] = [];
    for (let i = 0; i < 20; i += 1) {
      ids.push(
        ana.send('controller.command', {
          command: 'stackles.input.set',
          data: { buttons: i % 2 === 0 ? 4 : 0, seq: i + 1 },
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    for (const id of ids) await ana.next('command.ack', (m) => m.payload.correlationId === id);
    expect(ana.received.some((m) => m.type === 'protocol.error')).toBe(false);
    expect(errors).toEqual([]);
  });
});
