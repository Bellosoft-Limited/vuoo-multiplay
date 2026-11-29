import { randomUUID } from 'node:crypto';

import type { RoomSessionId } from '@vuoo/domain';
import {
  createExperienceRegistry,
  defineExperience,
  type ExperienceContext,
} from '@vuoo/experience-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import type { LiveRoom } from '@vuoo/multiplayer-core';
import { testCatalog } from '@vuoo/experience-sdk/testing';

import {
  controller,
  display,
  roomContext,
  roomSession,
  startTestServer,
  type TestServer,
} from '../realtime/test-support.js';
import { createExperienceSessions, type ExperienceSessions } from './sessions.js';

/**
 * Test experience: each response updates the public scoreboard and the private balance of whoever responded;
 * presence is recorded to check the LiveRoom notices.
 */
function probeDefinition(calls: string[]) {
  return defineExperience({
    manifest: {
      key: 'vuoo.probe',
      name: 'Probe',
      version: '1.0.0',
      sdkVersion: '1.1',
      locales: ['en-GB', 'pt-BR'],
      catalog: testCatalog('probe'),
      presentation: { display: 'required' },
      capabilities: ['multiplayer', 'controller'],
      entrypoints: { server: 'server', display: 'display', controller: 'controller' },
    },
    configurationSchema: z.strictObject({ bonus: z.int().default(0) }),
    commands: {
      'probe.answer.submit': {
        actors: ['participant'],
        payload: z.strictObject({ answer: z.string().min(1).max(10) }),
      },
    },
    events: {},
    create: () => {
      let context: ExperienceContext<{ bonus: number }> | undefined;
      let answers = 0;
      return {
        initialize: (received) => {
          context = received;
          calls.push(`initialize:${String(received.participants.length)}`);
          return Promise.resolve();
        },
        start: () => Promise.resolve(),
        handleCommand: async (command) => {
          if (!context || command.actor.role !== 'participant') return;
          const { answer } = command.payload as { answer: string };
          // Experience failures for the Runtime containment.
          if (answer === 'hang') {
            calls.push('hang');
            return new Promise<void>(() => undefined);
          }
          if (answer === 'boom') throw new Error('experience failure');
          answers += 1;
          await context.updateState({ answers: answers + context.configuration.bonus });
          await context.updateParticipantState(command.actor.participantId, { mine: answer });
        },
        participantJoined: (participant) => {
          calls.push(`joined:${participant.nickname}`);
          return Promise.resolve();
        },
        participantDisconnected: () => {
          calls.push('disconnected');
          return Promise.resolve();
        },
        participantReconnected: (participant) => {
          calls.push(`reconnected:${participant.nickname}`);
          return Promise.resolve();
        },
        participantLeft: () => {
          calls.push('left');
          return Promise.resolve();
        },
        stop: () => {
          calls.push('stop');
          return Promise.resolve();
        },
        dispose: () => {
          calls.push('dispose');
          return Promise.resolve();
        },
      };
    },
  });
}

let server: TestServer | undefined;
afterEach(async () => {
  await server?.stop();
  server = undefined;
});

async function setup(timeouts?: { commandMs?: number; lifecycleMs?: number }) {
  const calls: string[] = [];
  const errors: unknown[] = [];
  const bound: { gateway?: { liveRoom(id: RoomSessionId): LiveRoom | undefined } } = {};
  const experiences: ExperienceSessions = createExperienceSessions({
    registry: createExperienceRegistry([probeDefinition(calls)]),
    rooms: (roomSessionId) => bound.gateway?.liveRoom(roomSessionId),
    generateId: randomUUID,
    onError: (error) => errors.push(error),
    ...(timeouts ? { timeouts } : {}),
  });
  server = await startTestServer({}, undefined, { experiences });
  bound.gateway = server.gateway;
  return { server, experiences, calls, errors };
}

async function loadRunning(experiences: ExperienceSessions, session: RoomSessionId) {
  const loaded = await experiences.load({
    roomSessionId: session,
    roomId: roomContext(session).roomId,
    key: 'vuoo.probe',
    configuration: {},
    locale: 'en-GB',
    participants: [],
  });
  if (!loaded.ok) throw new Error(loaded.code);
  await loaded.instance.start();
  return loaded.instance;
}

describe('createExperienceSessions: public and private state through realtime', () => {
  it('without a loaded experience, the snapshot carries experience null and the command EXPERIENCE_NOT_READY', async () => {
    const { server } = await setup();
    const session = roomSession();
    const ana = await server.join(controller(session, 'Ana'));
    expect(ana.first('room.snapshot').payload.experience).toBeNull();
    const id = ana.send('controller.command', {
      command: 'probe.answer.submit',
      data: { answer: 'a' },
    });
    const error = await ana.next('protocol.error', (m) => m.payload.correlationId === id);
    expect(error.payload.code).toBe('EXPERIENCE_NOT_READY');
  });

  it('the private state goes only to the owner; the Display snapshot has the public state and never the private one', async () => {
    const { server, experiences } = await setup();
    const session = roomSession();
    const screen = await server.join(display(session));
    const ana = await server.join(controller(session, 'Ana'));
    const bia = await server.join(controller(session, 'Bia'));
    await loadRunning(experiences, session);

    const id = ana.send('controller.command', {
      command: 'probe.answer.submit',
      data: { answer: 'sim' },
    });
    // The state published by the command goes out before its ACK (ADR-0007).
    const own = await ana.next('experience.participant_state.updated');
    await ana.next('command.ack', (m) => m.payload.correlationId === id);
    expect(own.payload).toMatchObject({
      key: 'vuoo.probe',
      stateVersion: 2,
      state: { mine: 'sim' },
    });
    await bia.next('experience.state.updated');
    await screen.next('experience.state.updated');
    expect(bia.types()).not.toContain('experience.participant_state.updated');
    expect(screen.types()).not.toContain('experience.participant_state.updated');

    const late = await server.join(display(session));
    expect(late.first('room.snapshot').payload.experience).toEqual({
      key: 'vuoo.probe',
      status: 'RUNNING',
      stateVersion: 2,
      state: { answers: 1 },
      // The normalized configuration goes to all screens for the `mount` context (ADR-0009).
      configuration: { bonus: 0 },
    });
  });

  it('after reconnection, the Controller snapshot brings its own private state and only that', async () => {
    const { server, experiences } = await setup();
    const session = roomSession();
    const anaIdentity = controller(session, 'Ana');
    const ana = await server.join(anaIdentity);
    const bia = await server.join(controller(session, 'Bia'));
    await loadRunning(experiences, session);
    const id = ana.send('controller.command', {
      command: 'probe.answer.submit',
      data: { answer: 'sim' },
    });
    await ana.next('command.ack', (m) => m.payload.correlationId === id);

    ana.socket.close();
    await ana.closed;
    const again = await server.join(anaIdentity);
    expect(again.first('room.snapshot').payload.experience).toEqual({
      key: 'vuoo.probe',
      status: 'RUNNING',
      stateVersion: 2,
      state: { answers: 1 },
      configuration: { bonus: 0 },
      privateState: { mine: 'sim' },
    });

    const biaAgain = await server.join(controller(session, 'Bia'));
    expect(biaAgain.first('room.snapshot').payload.experience).not.toHaveProperty('privateState');
    expect(bia.types()).not.toContain('experience.participant_state.updated');
  });

  it('notifies the experience of the LiveRoom presence after INITIALIZE', async () => {
    const { server, experiences, calls } = await setup();
    const session = roomSession();
    await server.join(display(session));
    await loadRunning(experiences, session);
    const anaIdentity = controller(session, 'Ana');
    const ana = await server.join(anaIdentity);
    ana.socket.close();
    await ana.closed;
    await server.join(anaIdentity);
    await expect
      .poll(() => calls)
      .toEqual(['initialize:0', 'joined:Ana', 'disconnected', 'reconnected:Ana']);
  });

  it('isolation: the state of one session does not appear in another snapshot', async () => {
    const { server, experiences } = await setup();
    const first = roomSession();
    const second = roomSession();
    const ana = await server.join(controller(first, 'Ana'));
    await loadRunning(experiences, first);
    await loadRunning(experiences, second);
    const id = ana.send('controller.command', {
      command: 'probe.answer.submit',
      data: { answer: 'sim' },
    });
    await ana.next('command.ack', (m) => m.payload.correlationId === id);

    const other = await server.join(display(second));
    expect(other.first('room.snapshot').payload.experience).toMatchObject({
      stateVersion: 0,
      state: null,
    });
    expect(other.types()).not.toContain('experience.state.updated');
  });

  it('the instance survives the idle LiveRoom and is discarded when the session ends', async () => {
    const { server, experiences, calls } = await setup();
    const session = roomSession();
    const screen = await server.join(display(session));
    const ana = await server.join(controller(session, 'Ana'));
    await loadRunning(experiences, session);
    const id = ana.send('controller.command', {
      command: 'probe.answer.submit',
      data: { answer: 'sim' },
    });
    await ana.next('command.ack', (m) => m.payload.correlationId === id);
    // With no one who can come back, the LiveRoom leaves memory; the experience stays.
    ana.send('controller.leave', {});
    await ana.closed;
    screen.socket.close();
    await screen.closed;
    await expect.poll(() => server.gateway.liveRoom(session)).toBeUndefined();
    expect(experiences.get(session)?.status).toBe('RUNNING');

    const again = await server.join(display(session));
    expect(again.first('room.snapshot').payload.experience).toMatchObject({
      state: { answers: 1 },
    });

    await server.gateway.closeRoom(session, 'closed');
    expect(calls.slice(-2)).toEqual(['stop', 'dispose']);
    expect(experiences.get(session)).toBeUndefined();
    expect(
      await experiences.load({
        roomSessionId: session,
        roomId: roomContext(session).roomId,
        key: 'vuoo.probe',
        configuration: {},
        locale: 'en-GB',
        participants: [],
      }),
    ).toEqual({ ok: false, code: 'INVALID_STATE_TRANSITION' });
  });

  it('rejects a second instance in the session, an unknown experience and an invalid configuration', async () => {
    const { experiences } = await setup();
    const session = roomSession();
    const base = {
      roomSessionId: session,
      roomId: roomContext(session).roomId,
      key: 'vuoo.probe',
      configuration: {},
      locale: 'en-GB' as const,
      participants: [{ participantId: randomUUID(), nickname: 'Ana' }],
    };
    expect(await experiences.load({ ...base, key: 'vuoo.unknown' })).toEqual({
      ok: false,
      code: 'EXPERIENCE_NOT_FOUND',
    });
    expect(await experiences.load({ ...base, configuration: { bonus: 'x' } })).toMatchObject({
      ok: false,
      code: 'INVALID_CONFIGURATION',
    });
    expect((await experiences.load(base)).ok).toBe(true);
    expect(experiences.get(session)?.status).toBe('READY');
    expect(await experiences.load(base)).toEqual({ ok: false, code: 'INVALID_STATE_TRANSITION' });
  });

  it('hands the room locale to the experience context and refuses a locale outside its manifest (ADR-0011)', async () => {
    const probe = probeDefinition([]);
    const seen: string[] = [];
    const definition = {
      ...probe,
      manifest: { ...probe.manifest, locales: ['pt-BR' as const] },
      create: () => {
        const experience = probe.create();
        const initialize = experience.initialize.bind(experience);
        experience.initialize = (context) => {
          seen.push(context.locale);
          return initialize(context);
        };
        return experience;
      },
    };
    const experiences = createExperienceSessions({
      registry: createExperienceRegistry([definition]),
      rooms: () => undefined,
      generateId: randomUUID,
      onError: () => undefined,
    });
    const session = roomSession();
    const base = {
      roomSessionId: session,
      roomId: roomContext(session).roomId,
      key: 'vuoo.probe',
      configuration: {},
      participants: [],
    };
    expect(await experiences.load({ ...base, locale: 'en-GB' })).toEqual({
      ok: false,
      code: 'LOCALE_NOT_SUPPORTED',
    });
    expect(seen).toEqual([]);
    expect((await experiences.load({ ...base, locale: 'pt-BR' })).ok).toBe(true);
    expect(seen).toEqual(['pt-BR']);
    await experiences.get(session)?.dispose();
  });

  it('server shutdown discards all instances (ADR-0007)', async () => {
    const { experiences, calls } = await setup();
    const session = roomSession();
    await loadRunning(experiences, session);
    await server?.stop();
    server = undefined;
    expect(calls).toContain('dispose');
    expect(experiences.get(session)).toBeUndefined();
  });
});

describe('createExperienceSessions: containment of exceptions and deadlines (ADR-0007)', () => {
  it('a command that exceeds the deadline receives EXPERIENCE_TIMEOUT, the room keeps responding and another session is not affected', async () => {
    const { server, experiences, errors } = await setup({ commandMs: 50 });
    const first = roomSession();
    const second = roomSession();
    const ana = await server.join(controller(first, 'Ana'));
    const bia = await server.join(controller(second, 'Bia'));
    await loadRunning(experiences, first);
    await loadRunning(experiences, second);

    const hung = ana.send('controller.command', {
      command: 'probe.answer.submit',
      data: { answer: 'hang' },
    });
    // While the first session's experience does not respond, the second processes normally.
    const ok = bia.send('controller.command', {
      command: 'probe.answer.submit',
      data: { answer: 'sim' },
    });
    await bia.next('command.ack', (m) => m.payload.correlationId === ok);
    const timeout = await ana.next('protocol.error', (m) => m.payload.correlationId === hung);
    expect(timeout.payload.code).toBe('EXPERIENCE_TIMEOUT');
    // Default message of the code, without the deadline or internal details.
    expect(timeout.payload.message).toBe('The experience did not respond in time');
    expect(experiences.get(first)?.status).toBe('STOPPED');
    // The screens of the affected session receive the interruption notice; the other session receives nothing.
    expect(ana.first('experience.stopped').payload).toEqual({
      key: 'vuoo.probe',
      status: 'STOPPED',
    });
    expect(bia.types()).not.toContain('experience.stopped');
    expect(experiences.get(second)?.status).toBe('RUNNING');
    expect(errors).toHaveLength(1);

    // The room queue did not lock: the next command gets a response, and the snapshot shows STOPPED.
    const after = ana.send('controller.command', {
      command: 'probe.answer.submit',
      data: { answer: 'sim' },
    });
    const notReady = await ana.next('protocol.error', (m) => m.payload.correlationId === after);
    expect(notReady.payload.code).toBe('EXPERIENCE_NOT_READY');
    const late = await server.join(display(first));
    expect(late.first('room.snapshot').payload.experience).toMatchObject({ status: 'STOPPED' });
  });

  it('an experience exception becomes INTERNAL_ERROR only for the sender; another session continues (QA-I07)', async () => {
    const { server, experiences } = await setup();
    const first = roomSession();
    const second = roomSession();
    const ana = await server.join(controller(first, 'Ana'));
    const bia = await server.join(controller(second, 'Bia'));
    await loadRunning(experiences, first);
    await loadRunning(experiences, second);

    const boom = ana.send('controller.command', {
      command: 'probe.answer.submit',
      data: { answer: 'boom' },
    });
    const error = await ana.next('protocol.error', (m) => m.payload.correlationId === boom);
    expect(error.payload.code).toBe('INTERNAL_ERROR');
    expect(error.payload.message).toBe('An internal error occurred');
    expect(experiences.get(first)?.status).toBe('STOPPED');
    expect(ana.first('experience.stopped').payload.status).toBe('STOPPED');
    expect(ana.types().filter((type) => type === 'experience.stopped')).toHaveLength(1);

    const ok = bia.send('controller.command', {
      command: 'probe.answer.submit',
      data: { answer: 'sim' },
    });
    await bia.next('command.ack', (m) => m.payload.correlationId === ok);
    expect(experiences.get(second)?.status).toBe('RUNNING');
    expect(bia.types()).not.toContain('protocol.error');
  });

  it('closing the room discards the instance even with the experience locked', async () => {
    const { server, experiences, calls } = await setup({ commandMs: 50, lifecycleMs: 50 });
    const session = roomSession();
    const ana = await server.join(controller(session, 'Ana'));
    const instance = await loadRunning(experiences, session);
    const hung = ana.send('controller.command', {
      command: 'probe.answer.submit',
      data: { answer: 'hang' },
    });
    // The closing joins the room queue behind the locked command and only waits for its deadline.
    await expect.poll(() => calls).toContain('hang');
    await server.gateway.closeRoom(session, 'closed');
    expect(experiences.get(session)).toBeUndefined();
    expect(instance.disposed).toBe(true);
    const error = await ana.next('protocol.error', (m) => m.payload.correlationId === hung);
    expect(error.payload.code).toBe('EXPERIENCE_TIMEOUT');
    await ana.next('room.closed');
  });
});
