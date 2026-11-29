import { randomUUID } from 'node:crypto';

import { parseServerMessage, type ClientMessage, type ServerMessage } from '@vuoo/contracts';
import type { UserId, ParticipantId, RoomId, RoomSessionId } from '@vuoo/domain';
import {
  createExperienceRegistry,
  defineExperience,
  type ExperienceContext,
} from '@vuoo/experience-sdk';
import { isExperiencePublicationError, loadExperience } from '@vuoo/experience-sdk/runtime';
import { LiveRoom, type ConnectionIdentity, type RoomContext } from '@vuoo/multiplayer-core';
import { testCatalog } from '@vuoo/experience-sdk/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createRuntimeCommandPort } from './command-port.js';
import { createRuntimeOutput } from './output.js';

const SESSION = randomUUID() as RoomSessionId;
const ANA = randomUUID() as ParticipantId;
const BIA = randomUUID() as ParticipantId;
const OWNER = randomUUID() as UserId;
const CONTEXT: RoomContext = {
  roomId: randomUUID() as RoomId,
  name: 'Test room',
  status: 'OPEN',
  publicCode: 'ABC234',
  locale: 'en-GB',
  maxParticipants: 100,
  sessionSequenceNumber: 1,
};

/**
 * Test experience: each response publishes an event, the public scoreboard and the private balance of whoever
 * responded. The `bad` response tries to publish an undeclared event.
 */
function setup() {
  const contexts: ExperienceContext[] = [];
  const definition = defineExperience({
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
    configurationSchema: z.strictObject({}),
    commands: {
      'probe.answer.submit': {
        actors: ['participant'],
        payload: z.strictObject({ answer: z.string().min(1).max(10) }),
      },
    },
    events: {
      'probe.answer.received': { payload: z.strictObject({ answer: z.string() }) },
    },
    create: () => {
      let context: ExperienceContext | undefined;
      let answers = 0;
      return {
        initialize: (received) => {
          context = received;
          contexts.push(received);
          return Promise.resolve();
        },
        start: () => Promise.resolve(),
        handleCommand: async (command) => {
          if (!context || command.actor.role !== 'participant') return;
          const { answer } = command.payload as { answer: string };
          if (answer === 'bad') {
            await context.emit({ type: 'probe.undeclared', payload: {} });
            return;
          }
          answers += 1;
          await context.emit({ type: 'probe.answer.received', payload: { answer } });
          await context.updateState({ answers });
          await context.updateParticipantState(command.actor.participantId, { mine: answer });
        },
        stop: () => Promise.resolve(),
        dispose: () => Promise.resolve(),
      };
    },
  });

  const sent = new Map<string, ServerMessage[]>();
  let room: LiveRoom | undefined;
  const loaded = loadExperience({
    registry: createExperienceRegistry([definition]),
    key: 'vuoo.probe',
    configuration: {},
    locale: 'en-GB',
    roomId: CONTEXT.roomId,
    roomSessionId: SESSION,
    experienceInstanceId: randomUUID(),
    output: createRuntimeOutput('vuoo.probe', () => room),
  });
  if (!loaded.ok) throw new Error(loaded.code);
  const instance = loaded.instance;
  const errors: unknown[] = [];
  room = new LiveRoom({
    roomSessionId: SESSION,
    room: CONTEXT,
    outbox: {
      send(connectionId, data) {
        const parsed = parseServerMessage(JSON.parse(data));
        if (!parsed.ok) throw new Error(`mensagem fora do contrato: ${data}`);
        sent.set(connectionId, [...(sent.get(connectionId) ?? []), parsed.message]);
      },
      close: () => undefined,
    },
    scheduler: { schedule: () => () => undefined, now: () => Date.now() },
    generateId: randomUUID,
    resumeWindowMs: 60_000,
    dedupWindowMs: 60_000,
    commands: createRuntimeCommandPort(() => instance),
    onError: (error) => errors.push(error),
  });
  const liveRoom = room;

  function answer(connectionId: string, value: string): Promise<void> {
    const message = {
      protocolVersion: 1,
      messageId: randomUUID(),
      type: 'controller.command',
      payload: { command: 'probe.answer.submit', data: { answer: value } },
    } as ClientMessage;
    return liveRoom.handle(connectionId, message);
  }

  const experienceMessages = (connectionId: string) =>
    (sent.get(connectionId) ?? []).filter((message) => message.type.startsWith('experience.'));

  return {
    room: liveRoom,
    instance,
    contexts,
    errors,
    sent,
    answer,
    experienceMessages,
    unbind: () => {
      room = undefined;
    },
  };
}

const identity = (participantId: ParticipantId, nickname: string): ConnectionIdentity => ({
  clientType: 'CONTROLLER',
  roomSessionId: SESSION,
  room: CONTEXT,
  participant: { participantId, nickname },
});
const display: ConnectionIdentity = {
  clientType: 'DISPLAY',
  roomSessionId: SESSION,
  room: CONTEXT,
};
const admin: ConnectionIdentity = {
  clientType: 'HOST',
  roomSessionId: SESSION,
  room: CONTEXT,
  hostUserId: OWNER,
};

async function running() {
  const ctx = setup();
  await ctx.room.attach('d1', display);
  await ctx.room.attach('a1', admin);
  await ctx.room.attach('c1', identity(ANA, 'Ana'));
  await ctx.room.attach('c2', identity(BIA, 'Bia'));
  await ctx.instance.initialize([
    { participantId: ANA, nickname: 'Ana' },
    { participantId: BIA, nickname: 'Bia' },
  ]);
  await ctx.instance.start();
  return ctx;
}

describe('createRuntimeOutput: contexto → Runtime → LiveRoom (ADR-0007)', () => {
  it('event and public state reach everyone; the private state only the author Controller', async () => {
    const { answer, experienceMessages, sent } = await running();
    await answer('c1', 'blue');
    for (const connectionId of ['d1', 'a1', 'c2']) {
      expect(
        experienceMessages(connectionId).map((m) => m.type),
        connectionId,
      ).toEqual(['experience.event', 'experience.state.updated']);
    }
    expect(experienceMessages('c1')).toEqual([
      expect.objectContaining({
        type: 'experience.event',
        payload: {
          key: 'vuoo.probe',
          event: {
            type: 'probe.answer.received',
            eventId: expect.any(String) as string,
            payload: { answer: 'blue' },
          },
        },
      }),
      expect.objectContaining({
        type: 'experience.state.updated',
        payload: { key: 'vuoo.probe', stateVersion: 1, state: { answers: 1 } },
      }),
      expect.objectContaining({
        type: 'experience.participant_state.updated',
        payload: { key: 'vuoo.probe', stateVersion: 2, state: { mine: 'blue' } },
      }),
    ]);
    // O ACK do comando vem depois do que ele publicou.
    expect((sent.get('c1') ?? []).slice(-4).map((m) => m.type)).toEqual([
      'experience.event',
      'experience.state.updated',
      'experience.participant_state.updated',
      'command.ack',
    ]);
  });

  it('an undeclared event is not published and the command receives INTERNAL_ERROR', async () => {
    const { answer, experienceMessages, sent, errors } = await running();
    await answer('c1', 'bad');
    for (const connectionId of ['d1', 'a1', 'c1', 'c2']) {
      expect(experienceMessages(connectionId), connectionId).toEqual([]);
    }
    const reply = (sent.get('c1') ?? []).at(-1);
    expect(reply).toMatchObject({ type: 'protocol.error', payload: { code: 'INTERNAL_ERROR' } });
    expect(isExperiencePublicationError(errors[0])).toBe(true);
  });

  it('private state of a participant outside the room is rejected with UNKNOWN_PARTICIPANT', async () => {
    const { contexts, experienceMessages } = await running();
    const context = contexts[0];
    if (!context) throw new Error('no context');
    const error: unknown = await context.updateParticipantState(randomUUID(), {}).then(
      () => undefined,
      (rejected: unknown) => rejected,
    );
    expect(isExperiencePublicationError(error) && error.code).toBe('UNKNOWN_PARTICIPANT');
    for (const connectionId of ['d1', 'a1', 'c1', 'c2']) {
      expect(experienceMessages(connectionId)).toEqual([]);
    }
  });

  it('the context does not expose the LiveRoom, connections, database or credentials (05 §7, §12)', async () => {
    const { contexts } = await running();
    const context = contexts[0];
    expect(Object.keys(context ?? {}).sort()).toEqual([
      'capabilities',
      'configuration',
      'emit',
      'experienceInstanceId',
      'locale',
      'participants',
      'roomId',
      'roomSessionId',
      'serverTime',
      'updateParticipantState',
      'updateState',
    ]);
    const serialized = JSON.stringify(context);
    expect(serialized).not.toContain(OWNER);
    expect(serialized).not.toContain(CONTEXT.publicCode);
  });

  it('without a LiveRoom in memory, publication does not fail and goes nowhere', async () => {
    const { contexts, experienceMessages, unbind } = await running();
    unbind();
    const context = contexts[0];
    if (!context) throw new Error('no context');
    await context.emit({ type: 'probe.answer.received', payload: { answer: 'x' } });
    await context.updateState({ answers: 0 });
    await context.updateParticipantState(ANA, {});
    expect(experienceMessages('d1')).toEqual([]);
  });
});
