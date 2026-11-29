import { randomUUID } from 'node:crypto';

import { parseServerMessage, type ClientMessage, type ServerMessage } from '@vuoo/contracts';
import type { UserId, ParticipantId, RoomId, RoomSessionId } from '@vuoo/domain';
import {
  createExperienceRegistry,
  defineExperience,
  ExperienceError,
  type ExperienceCommand,
} from '@vuoo/experience-sdk';
import { loadExperience, type ExperienceRuntimeInstance } from '@vuoo/experience-sdk/runtime';
import { LiveRoom, type ConnectionIdentity, type RoomContext } from '@vuoo/multiplayer-core';
import { testCatalog } from '@vuoo/experience-sdk/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createRuntimeCommandPort } from './command-port.js';

const SESSION = randomUUID() as RoomSessionId;
const ANA = randomUUID() as ParticipantId;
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

/** Test experience with a participant command and an administrator command. */
function setup() {
  const received: ExperienceCommand[] = [];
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
      entrypoints: {
        server: 'server',
        display: 'display',
        controller: 'controller',
      },
    },
    configurationSchema: z.strictObject({}),
    commands: {
      'probe.answer.submit': {
        actors: ['participant'],
        payload: z.strictObject({ answer: z.string().trim().min(1).max(10) }),
      },
      'probe.round.skip': { actors: ['host'], payload: z.strictObject({}) },
    },
    events: {},
    create: () => ({
      initialize: () => Promise.resolve(),
      start: () => Promise.resolve(),
      handleCommand: (command) => {
        received.push(command);
        const answer = (command.payload as { answer?: string }).answer;
        return answer === 'nope'
          ? Promise.reject(new ExperienceError('COMMAND_NOT_ALLOWED', 'resposta recusada'))
          : Promise.resolve();
      },
      stop: () => Promise.resolve(),
      dispose: () => Promise.resolve(),
    }),
  });
  const loaded = loadExperience({
    registry: createExperienceRegistry([definition]),
    key: 'vuoo.probe',
    configuration: {},
    locale: 'en-GB',
    roomId: CONTEXT.roomId,
    roomSessionId: SESSION,
    experienceInstanceId: randomUUID(),
    output: {
      emit: () => Promise.resolve(),
      updateState: () => Promise.resolve(),
      updateParticipantState: () => Promise.resolve(),
    },
  });
  if (!loaded.ok) throw new Error(loaded.code);
  const instance = loaded.instance;
  let current: ExperienceRuntimeInstance | undefined = instance;

  const sent = new Map<string, ServerMessage[]>();
  const room = new LiveRoom({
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
    commands: createRuntimeCommandPort(() => current),
  });

  /** Sends the command and returns the correlated response: `ack` or the error code. */
  async function send(
    connectionId: string,
    type: 'controller.command' | 'host.command',
    command: string,
    data: Record<string, unknown>,
    messageId: string = randomUUID(),
  ): Promise<string> {
    const message = {
      protocolVersion: 1,
      messageId,
      type,
      payload: { command, data },
    } as ClientMessage;
    await room.handle(connectionId, message);
    const reply = (sent.get(connectionId) ?? [])
      .filter(
        (m) =>
          (m.type === 'command.ack' || m.type === 'protocol.error') &&
          m.payload.correlationId === messageId,
      )
      .at(-1);
    if (reply?.type === 'command.ack') return 'ack';
    if (reply?.type === 'protocol.error') return reply.payload.code;
    return 'no response';
  }

  return {
    room,
    send,
    received,
    instance,
    unload: () => {
      current = undefined;
    },
  };
}

const controller: ConnectionIdentity = {
  clientType: 'CONTROLLER',
  roomSessionId: SESSION,
  room: CONTEXT,
  participant: { participantId: ANA, nickname: 'Ana' },
};
const admin: ConnectionIdentity = {
  clientType: 'HOST',
  roomSessionId: SESSION,
  room: CONTEXT,
  hostUserId: OWNER,
};

async function running() {
  const ctx = setup();
  await ctx.room.attach('c1', controller);
  await ctx.room.attach('a1', admin);
  await ctx.instance.initialize([{ participantId: ANA, nickname: 'Ana' }]);
  await ctx.instance.start();
  return ctx;
}

describe('createRuntimeCommandPort: LiveRoom → Runtime', () => {
  it('forwards the valid command with the connection actor and the normalized payload', async () => {
    const { send, received } = await running();
    expect(
      await send('c1', 'controller.command', 'probe.answer.submit', { answer: ' blue ' }),
    ).toBe('ack');
    expect(await send('a1', 'host.command', 'probe.round.skip', {})).toBe('ack');
    expect(received).toEqual([
      expect.objectContaining({
        type: 'probe.answer.submit',
        actor: { role: 'participant', participantId: ANA },
        payload: { answer: 'blue' },
      }),
      expect.objectContaining({ type: 'probe.round.skip', actor: { role: 'host' } }),
    ]);
    // The owner's user id does not reach the experience.
    expect(JSON.stringify(received)).not.toContain(OWNER);
  });

  it('namespace, type, role and schema are checked by the Runtime before the experience', async () => {
    const { send, received } = await running();
    expect(await send('c1', 'controller.command', 'other.answer.submit', { answer: 'a' })).toBe(
      'INVALID_EXPERIENCE_COMMAND',
    );
    expect(await send('c1', 'controller.command', 'probe.unknown', {})).toBe(
      'INVALID_EXPERIENCE_COMMAND',
    );
    expect(await send('c1', 'controller.command', 'probe.answer.submit', { answer: '' })).toBe(
      'INVALID_EXPERIENCE_COMMAND',
    );
    expect(await send('c1', 'controller.command', 'probe.round.skip', {})).toBe('FORBIDDEN');
    expect(await send('a1', 'host.command', 'probe.answer.submit', { answer: 'a' })).toBe(
      'FORBIDDEN',
    );
    expect(received).toEqual([]);
  });

  it('an experience rejection becomes protocol.error with its code', async () => {
    const { send } = await running();
    expect(await send('c1', 'controller.command', 'probe.answer.submit', { answer: 'nope' })).toBe(
      'COMMAND_NOT_ALLOWED',
    );
  });

  it('without an instance or outside RUNNING, EXPERIENCE_NOT_READY', async () => {
    const ctx = setup();
    await ctx.room.attach('c1', controller);
    expect(await ctx.send('c1', 'controller.command', 'probe.answer.submit', { answer: 'a' })).toBe(
      'EXPERIENCE_NOT_READY',
    );
    ctx.unload();
    expect(await ctx.send('c1', 'controller.command', 'probe.answer.submit', { answer: 'a' })).toBe(
      'EXPERIENCE_NOT_READY',
    );
    expect(ctx.received).toEqual([]);
  });

  it('the same messageId does not reach the experience twice', async () => {
    const { send, received } = await running();
    const messageId = randomUUID();
    expect(
      await send('c1', 'controller.command', 'probe.answer.submit', { answer: 'a' }, messageId),
    ).toBe('ack');
    expect(
      await send('c1', 'controller.command', 'probe.answer.submit', { answer: 'a' }, messageId),
    ).toBe('ack');
    expect(received).toHaveLength(1);
  });
});
