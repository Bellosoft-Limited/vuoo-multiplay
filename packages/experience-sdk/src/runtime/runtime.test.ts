import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { defineExperience } from '../definition.js';
import { ExperienceError } from '../errors.js';
import { createExperienceRegistry } from '../registry.js';
import { testCatalog } from '../testing/catalog.js';
import type { Experience, ExperienceCommand, ExperienceContext } from '../types.js';
import {
  isExperiencePublicationError,
  isExperienceRuntimeError,
  isExperienceTimeoutError,
  loadExperience,
  RUNTIME_COMMAND_TIMEOUT_MS,
  RUNTIME_LIFECYCLE_TIMEOUT_MS,
  type ExperienceRuntimeInstance,
  type ExperienceRuntimeOutput,
  type RuntimeCommand,
  type RuntimeTimeouts,
} from './index.js';

const configurationSchema = z.strictObject({ rounds: z.int().min(1).default(3) });
type Config = z.infer<typeof configurationSchema>;

interface Probe {
  calls: string[];
  contexts: ExperienceContext<Config>[];
  failOn: Set<string>;
  /** Steps that never respond. */
  hangOn: Set<string>;
  /** Steps that throw a synchronous exception before returning the promise. */
  throwOn: Set<string>;
  payloads: unknown[];
  actors: ExperienceCommand['actor'][];
}

function probeExperience(probe: Probe, pausable: boolean): Experience<Config> {
  const step = (name: string) => () => {
    probe.calls.push(name);
    if (probe.throwOn.has(name)) throw new Error(`synchronous exception in ${name}`);
    if (probe.hangOn.has(name)) return new Promise<void>(() => undefined);
    return probe.failOn.has(name)
      ? Promise.reject(new Error(`failure in ${name}`))
      : Promise.resolve();
  };
  const experience: Experience<Config> = {
    initialize: (context) => {
      probe.contexts.push(context);
      return step('initialize')();
    },
    start: step('start'),
    handleCommand: (command: ExperienceCommand) => {
      probe.calls.push(`command:${command.type}`);
      probe.payloads.push(command.payload);
      probe.actors.push(command.actor);
      if (command.type === 'probe.rejected') {
        return Promise.reject(new ExperienceError('COMMAND_NOT_ALLOWED'));
      }
      return step('command')();
    },
    participantJoined: (participant) => step(`joined:${participant.participantId}`)(),
    participantLeft: (participantId) => step(`left:${participantId}`)(),
    participantDisconnected: (participantId) => step(`disconnected:${participantId}`)(),
    participantReconnected: (participant) => step(`reconnected:${participant.participantId}`)(),
    stop: step('stop'),
    dispose: step('dispose'),
  };
  if (pausable) {
    experience.pause = step('pause');
    experience.resume = step('resume');
  }
  return experience;
}

function setup(options: { pausable?: boolean; timeouts?: Partial<RuntimeTimeouts> } = {}) {
  const pausable = options.pausable ?? true;
  const probe: Probe = {
    calls: [],
    contexts: [],
    failOn: new Set(),
    hangOn: new Set(),
    throwOn: new Set(),
    payloads: [],
    actors: [],
  };
  const definition = defineExperience({
    manifest: {
      key: 'vuoo.probe',
      name: 'Probe',
      version: '1.2.3',
      sdkVersion: '1.1',
      locales: ['en-GB', 'pt-BR'],
      catalog: testCatalog('probe'),
      presentation: { display: 'required' },
      capabilities: ['multiplayer', 'controller', ...(pausable ? ['pause' as const] : [])],
      entrypoints: {
        server: 'server',
        display: 'display',
        controller: 'controller',
      },
    },
    configurationSchema,
    commands: {
      'probe.roll': {
        actors: ['participant'],
        payload: z.strictObject({ dice: z.int().min(1).max(3).default(1) }),
      },
      'probe.rejected': { actors: ['participant', 'host'], payload: z.strictObject({}) },
      'probe.reset': { actors: ['host'], payload: z.strictObject({}) },
    },
    events: {
      'probe.ready': { payload: z.strictObject({}) },
      'probe.late': { payload: z.strictObject({}) },
      'probe.rolled': {
        payload: z.strictObject({ value: z.int().min(1).max(6), label: z.string().trim() }),
      },
    },
    create: () => probeExperience(probe, pausable),
  });
  const registry = createExperienceRegistry([definition]);
  const published: { target: string; value: unknown }[] = [];
  const output: ExperienceRuntimeOutput = {
    emit: (event) => {
      published.push({ target: 'event', value: event });
      return Promise.resolve();
    },
    updateState: (state) => {
      published.push({ target: 'state', value: state });
      return Promise.resolve();
    },
    updateParticipantState: (participantId, state) => {
      published.push({ target: `private:${participantId}`, value: state });
      return Promise.resolve();
    },
  };
  function load(roomId = 'room-a'): ExperienceRuntimeInstance {
    const result = loadExperience({
      registry,
      key: 'vuoo.probe',
      configuration: {},
      locale: 'pt-BR',
      roomId,
      roomSessionId: `${roomId}-session`,
      experienceInstanceId: `${roomId}-instance`,
      output,
      now: () => new Date('2026-11-06T12:00:00.000Z'),
      ...(options.timeouts ? { timeouts: options.timeouts } : {}),
    });
    if (!result.ok) throw new Error(result.code);
    return result.instance;
  }
  return { probe, registry, output, published, load };
}

const participants = [{ participantId: 'p1', nickname: 'Ana' }];
let commandCounter = 0;
const command = (type = 'probe.roll', overrides: Partial<RuntimeCommand> = {}): RuntimeCommand => ({
  type,
  commandId: `c${String(++commandCounter)}`,
  sender: { participantId: 'p1', isHost: false },
  payload: {},
  ...overrides,
});
/** A host without a seat (ADR-0008). */
const HOST = { participantId: null, isHost: true };

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

async function expectInvalidOrder(promise: Promise<unknown>, action: string, from: string) {
  const error = await rejection(promise);
  expect(isExperienceRuntimeError(error), String(error)).toBe(true);
  if (isExperienceRuntimeError(error)) {
    expect(error.code).toBe('INVALID_STATE_TRANSITION');
    expect(error.action).toBe(action);
    expect(error.from).toBe(from);
  }
}

describe('loadExperience (LOAD)', () => {
  it('creates the instance in LOADED, without calling the experience, bound to the loaded version', () => {
    const { load, probe } = setup();
    const instance = load();
    expect(instance.status).toBe('LOADED');
    expect(instance.disposed).toBe(false);
    expect(instance.manifest).toEqual({ key: 'vuoo.probe', version: '1.2.3' });
    expect(probe.calls).toEqual([]);
  });

  it('refuses an unregistered experience and an invalid configuration before creating the instance', () => {
    const { registry, output } = setup();
    const base = {
      registry,
      locale: 'en-GB' as const,
      roomId: 'r',
      roomSessionId: 's',
      experienceInstanceId: 'i',
      output,
    };
    expect(loadExperience({ ...base, key: 'vuoo.other', configuration: {} })).toEqual({
      ok: false,
      code: 'EXPERIENCE_NOT_FOUND',
    });
    expect(loadExperience({ ...base, key: 'vuoo.probe', configuration: { rounds: 0 } })).toEqual({
      ok: false,
      code: 'INVALID_CONFIGURATION',
      fields: ['rounds'],
    });
  });
});

describe('ExperienceRuntimeInstance: lifecycle (docs/domain-model.md §8; docs/experience-sdk.md §5)', () => {
  it('percorre LOAD → INITIALIZE → START → PAUSE → RESUME → STOP → DISPOSE', async () => {
    const { load, probe } = setup();
    const instance = load();
    await instance.initialize(participants);
    expect(instance.status).toBe('READY');
    await instance.start();
    expect(instance.status).toBe('RUNNING');
    await instance.pause();
    expect(instance.status).toBe('PAUSED');
    await instance.resume();
    expect(instance.status).toBe('RUNNING');
    await instance.stop();
    expect(instance.status).toBe('STOPPED');
    await instance.dispose();
    expect(instance.disposed).toBe(true);
    expect(probe.calls).toEqual(['initialize', 'start', 'pause', 'resume', 'stop', 'dispose']);
  });

  it('delivers the context with normalized configuration, server ids and a copy of the participants', async () => {
    const { load, probe } = setup();
    const list = [{ participantId: 'p1', nickname: 'Ana' }];
    await load().initialize(list);
    list.push({ participantId: 'p2', nickname: 'Bia' });
    const context = probe.contexts[0];
    expect(context).toMatchObject({
      roomId: 'room-a',
      roomSessionId: 'room-a-session',
      experienceInstanceId: 'room-a-instance',
      configuration: { rounds: 3 },
      locale: 'pt-BR',
      participants: [{ participantId: 'p1', nickname: 'Ana' }],
      serverTime: '2026-11-06T12:00:00.000Z',
      capabilities: ['multiplayer', 'controller', 'pause'],
    });
    expect(Object.isFrozen(context)).toBe(true);
    expect(Object.keys(context ?? {}).sort()).toEqual(
      [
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
      ].sort(),
    );
  });

  it('rejects out-of-order calls with INVALID_STATE_TRANSITION, without calling the experience', async () => {
    const { load, probe } = setup();
    const instance = load();
    await expectInvalidOrder(instance.start(), 'start', 'LOADED');
    await expectInvalidOrder(instance.pause(), 'pause', 'LOADED');
    await expectInvalidOrder(instance.stop(), 'stop', 'LOADED');
    await expectInvalidOrder(
      instance.participantJoined({ participantId: 'p2', nickname: 'Bia' }),
      'participant',
      'LOADED',
    );
    await instance.initialize(participants);
    await expectInvalidOrder(instance.initialize(participants), 'initialize', 'READY');
    await expectInvalidOrder(instance.resume(), 'resume', 'READY');
    await instance.start();
    await expectInvalidOrder(instance.start(), 'start', 'RUNNING');
    await expectInvalidOrder(instance.resume(), 'resume', 'RUNNING');
    await instance.stop();
    await expectInvalidOrder(instance.start(), 'start', 'STOPPED');
    await expectInvalidOrder(instance.pause(), 'pause', 'STOPPED');
    await instance.dispose();
    await expectInvalidOrder(instance.initialize(participants), 'initialize', 'DISPOSED');
    await expectInvalidOrder(instance.stop(), 'stop', 'DISPOSED');
    expect(probe.calls).toEqual(['initialize', 'start', 'stop', 'dispose']);
  });

  it('refuses pause and resume when the experience does not declare the pause capability', async () => {
    const { load, probe } = setup({ pausable: false });
    const instance = load();
    await instance.initialize(participants);
    await instance.start();
    await expectInvalidOrder(instance.pause(), 'pause', 'RUNNING');
    expect(instance.status).toBe('RUNNING');
    expect(probe.calls).toEqual(['initialize', 'start']);
  });

  it('repeated STOP and DISPOSE do not call the experience again', async () => {
    const { load, probe } = setup();
    const instance = load();
    await instance.initialize(participants);
    await instance.start();
    await Promise.all([instance.stop(), instance.stop()]);
    await Promise.all([instance.dispose(), instance.dispose()]);
    expect(probe.calls).toEqual(['initialize', 'start', 'stop', 'dispose']);
  });

  it('DISPOSE in RUNNING stops first; in READY it cancels; in LOADED it does not call the experience', async () => {
    const running = setup();
    const a = running.load();
    await a.initialize(participants);
    await a.start();
    await a.dispose();
    expect(running.probe.calls).toEqual(['initialize', 'start', 'stop', 'dispose']);

    const ready = setup();
    const b = ready.load();
    await b.initialize(participants);
    await b.dispose();
    expect(ready.probe.calls).toEqual(['initialize', 'stop', 'dispose']);

    const loaded = setup();
    const c = loaded.load();
    await c.dispose();
    expect(c.disposed).toBe(true);
    expect(loaded.probe.calls).toEqual([]);
  });

  it("serializes concurrent calls: the order is checked at each one's turn", async () => {
    const { load, probe } = setup();
    const instance = load();
    const initialize = instance.initialize(participants);
    const start = instance.start();
    const second = instance.initialize(participants);
    await initialize;
    await start;
    await expectInvalidOrder(second, 'initialize', 'RUNNING');
    expect(probe.calls).toEqual(['initialize', 'start']);
  });

  it('an experience failure in a step leads to STOPPED, and DISPOSE still clears the instance', async () => {
    const { load, probe } = setup();
    probe.failOn.add('start');
    const instance = load();
    await instance.initialize(participants);
    expect(await rejection(instance.start())).toBeInstanceOf(Error);
    expect(instance.status).toBe('STOPPED');
    await instance.dispose();
    expect(probe.calls).toEqual(['initialize', 'start', 'dispose']);
  });

  it('if STOP fails during DISPOSE, the experience still receives DISPOSE', async () => {
    const { load, probe } = setup();
    probe.failOn.add('stop');
    const instance = load();
    await instance.initialize(participants);
    await instance.start();
    expect(await rejection(instance.dispose())).toBeInstanceOf(Error);
    expect(instance.disposed).toBe(true);
    expect(probe.calls).toEqual(['initialize', 'start', 'stop', 'dispose']);
  });
});

describe('ExperienceRuntimeInstance: commands and presence according to state', () => {
  it('forwards commands only in RUNNING; otherwise EXPERIENCE_NOT_READY', async () => {
    const { load, probe } = setup();
    const instance = load();
    expect(await instance.handleCommand(command())).toEqual({
      ok: false,
      code: 'EXPERIENCE_NOT_READY',
    });
    await instance.initialize(participants);
    expect(await instance.handleCommand(command())).toEqual({
      ok: false,
      code: 'EXPERIENCE_NOT_READY',
    });
    await instance.start();
    expect(await instance.handleCommand(command())).toEqual({ ok: true });
    expect(await instance.handleCommand(command('probe.rejected'))).toEqual({
      ok: false,
      code: 'COMMAND_NOT_ALLOWED',
    });
    await instance.pause();
    expect((await instance.handleCommand(command())).ok).toBe(false);
    await instance.resume();
    await instance.stop();
    expect(await instance.handleCommand(command())).toEqual({
      ok: false,
      code: 'EXPERIENCE_NOT_READY',
    });
    await instance.dispose();
    expect((await instance.handleCommand(command())).ok).toBe(false);
    expect(probe.calls.filter((call) => call.startsWith('command:'))).toEqual([
      'command:probe.roll',
      'command:probe.rejected',
    ]);
  });

  it('delivers presence after INITIALIZE and ignores it after STOP', async () => {
    const { load, probe } = setup();
    const instance = load();
    await instance.initialize(participants);
    await instance.participantJoined({ participantId: 'p2', nickname: 'Bia' });
    await instance.start();
    await instance.participantDisconnected('p2');
    await instance.participantReconnected({ participantId: 'p2', nickname: 'Bia' });
    await instance.participantLeft('p2');
    await instance.stop();
    await instance.participantJoined({ participantId: 'p3', nickname: 'Caio' });
    await instance.dispose();
    await instance.participantLeft('p1');
    expect(probe.calls).toEqual([
      'initialize',
      'joined:p2',
      'start',
      'disconnected:p2',
      'reconnected:p2',
      'left:p2',
      'stop',
      'dispose',
    ]);
  });
});

describe('ExperienceRuntimeInstance: context and isolation', () => {
  it('publishes through the Runtime destination and discards what arrives after DISPOSE', async () => {
    const { load, probe, published } = setup();
    const instance = load();
    await instance.initialize(participants);
    const context = probe.contexts[0];
    if (!context) throw new Error('no context');
    await context.emit({ type: 'probe.ready', payload: {} });
    await context.updateState({ round: 1 });
    await context.updateParticipantState('p1', { balance: 10 });
    await instance.dispose();
    await context.emit({ type: 'probe.late', payload: {} });
    await context.updateState({ round: 2 });
    expect(published).toEqual([
      { target: 'event', value: { type: 'probe.ready', payload: {} } },
      { target: 'state', value: { stateVersion: 1, state: { round: 1 } } },
      { target: 'private:p1', value: { stateVersion: 2, state: { balance: 10 } } },
    ]);
  });

  it('each room gets its own instance and context; discarding one does not affect the other', async () => {
    const { load, probe } = setup();
    const a = load('room-a');
    const b = load('room-b');
    await a.initialize(participants);
    await b.initialize(participants);
    await a.start();
    await b.start();
    const [contextA, contextB] = probe.contexts;
    expect(contextA).not.toBe(contextB);
    expect(contextA?.roomId).toBe('room-a');
    expect(contextB?.roomId).toBe('room-b');
    await a.dispose();
    expect(b.status).toBe('RUNNING');
    expect(await b.handleCommand(command())).toEqual({ ok: true });
  });
});

describe('ExperienceRuntimeInstance: namespace, schema, role and deduplication', () => {
  async function running() {
    const ctx = setup();
    const instance = ctx.load();
    await instance.initialize(participants);
    await instance.start();
    return { ...ctx, instance };
  }
  const commandCalls = (probe: Probe) => probe.calls.filter((call) => call.startsWith('command:'));

  it('refuses a type outside the namespace or undeclared without calling the experience', async () => {
    const { instance, probe } = await running();
    for (const type of ['other.roll', 'probex.roll', 'probe', 'probe.unknown', 'probe.__proto__']) {
      expect(await instance.handleCommand(command(type)), type).toEqual({
        ok: false,
        code: 'INVALID_EXPERIENCE_COMMAND',
      });
    }
    expect(commandCalls(probe)).toEqual([]);
  });

  it('refuses a payload outside the schema and delivers the normalized payload to the experience', async () => {
    const { instance, probe } = await running();
    for (const payload of [{ dice: 4 }, { dice: '1' }, { dice: 1, extra: true }, null, []]) {
      expect(
        await instance.handleCommand(command('probe.roll', { payload })),
        JSON.stringify(payload),
      ).toEqual({
        ok: false,
        code: 'INVALID_EXPERIENCE_COMMAND',
      });
    }
    expect(commandCalls(probe)).toEqual([]);
    expect(await instance.handleCommand(command('probe.roll', { payload: {} }))).toEqual({
      ok: true,
    });
    expect(probe.payloads).toEqual([{ dice: 1 }]);
  });

  it('refuses with FORBIDDEN a sender without the rights of a role declared for the command', async () => {
    const { instance, probe } = await running();
    expect(await instance.handleCommand(command('probe.reset'))).toEqual({
      ok: false,
      code: 'FORBIDDEN',
    });
    expect(await instance.handleCommand(command('probe.roll', { sender: HOST }))).toEqual({
      ok: false,
      code: 'FORBIDDEN',
    });
    expect(commandCalls(probe)).toEqual([]);
    expect(await instance.handleCommand(command('probe.reset', { sender: HOST }))).toEqual({
      ok: true,
    });
    expect(await instance.handleCommand(command('probe.rejected', { sender: HOST }))).toEqual({
      ok: false,
      code: 'COMMAND_NOT_ALLOWED',
    });
  });

  it('a participant with host rights sends host commands as the host and its own as a participant (ADR-0008)', async () => {
    const { instance, probe } = await running();
    const owner = { participantId: 'p1', isHost: true };
    expect(await instance.handleCommand(command('probe.reset', { sender: owner }))).toEqual({
      ok: true,
    });
    expect(await instance.handleCommand(command('probe.roll', { sender: owner }))).toEqual({
      ok: true,
    });
    expect(probe.actors).toEqual([{ role: 'host' }, { role: 'participant', participantId: 'p1' }]);
  });

  it('QA-S04: the same commandId from the same actor gets the memorized result without calling the experience', async () => {
    const { instance, probe } = await running();
    const once = command('probe.roll');
    expect(await instance.handleCommand(once)).toEqual({ ok: true });
    expect(await instance.handleCommand(once)).toEqual({ ok: true });
    const rejected = command('probe.rejected');
    const outcome = { ok: false, code: 'COMMAND_NOT_ALLOWED' };
    expect(await instance.handleCommand(rejected)).toEqual(outcome);
    expect(await instance.handleCommand(rejected)).toEqual(outcome);
    expect(commandCalls(probe)).toEqual(['command:probe.roll', 'command:probe.rejected']);
  });

  it('the same commandId from another actor is another command', async () => {
    const { instance, probe } = await running();
    const ana = command('probe.roll');
    await instance.handleCommand(ana);
    await instance.handleCommand({ ...ana, sender: { participantId: 'p2', isHost: false } });
    await instance.handleCommand({ ...ana, type: 'probe.reset', sender: HOST });
    expect(commandCalls(probe)).toEqual([
      'command:probe.roll',
      'command:probe.roll',
      'command:probe.reset',
    ]);
  });

  it('the memorized result holds after STOP; what did not reach the experience is not memorized', async () => {
    const ctx = setup();
    const instance = ctx.load();
    await instance.initialize(participants);
    const early = command('probe.roll');
    expect(await instance.handleCommand(early)).toEqual({
      ok: false,
      code: 'EXPERIENCE_NOT_READY',
    });
    await instance.start();
    expect(await instance.handleCommand(early)).toEqual({ ok: true });
    await instance.stop();
    expect(await instance.handleCommand(early)).toEqual({ ok: true });
    expect(await instance.handleCommand(command('probe.roll'))).toEqual({
      ok: false,
      code: 'EXPERIENCE_NOT_READY',
    });
    expect(commandCalls(ctx.probe)).toEqual(['command:probe.roll']);
  });

  it('an experience exception is not memorized and leads the instance to STOPPED', async () => {
    const { instance, probe } = await running();
    probe.failOn.add('command');
    const crashing = command('probe.roll');
    expect(await rejection(instance.handleCommand(crashing))).toBeInstanceOf(Error);
    expect(instance.status).toBe('STOPPED');
    expect(await instance.handleCommand(crashing)).toEqual({
      ok: false,
      code: 'EXPERIENCE_NOT_READY',
    });
  });
});

describe('ExperienceRuntimeInstance: event and state publication (ADR-0007)', () => {
  async function running() {
    const ctx = setup();
    const instance = ctx.load();
    await instance.initialize(participants);
    await instance.start();
    const context = ctx.probe.contexts[0];
    if (!context) throw new Error('no context');
    return { ...ctx, instance, context };
  }

  async function expectPublicationError(promise: Promise<unknown>, code: string) {
    const error = await rejection(promise);
    expect(isExperiencePublicationError(error), String(error)).toBe(true);
    if (isExperiencePublicationError(error)) expect(error.code).toBe(code);
  }

  it('publishes a declared event with the payload normalized by the schema', async () => {
    const { context, published } = await running();
    await context.emit({ type: 'probe.rolled', payload: { value: 4, label: ' quatro ' } });
    expect(published).toEqual([
      { target: 'event', value: { type: 'probe.rolled', payload: { value: 4, label: 'quatro' } } },
    ]);
  });

  it('refuses an event outside the namespace, undeclared or with a payload outside the schema, without publishing', async () => {
    const { context, published, instance } = await running();
    const invalid = [
      { type: 'other.rolled', payload: {} },
      { type: 'probe.unknown', payload: {} },
      { type: 'probe.rolled', payload: { value: 7, label: 'sete' } },
      { type: 'probe.rolled', payload: { value: 1, label: 'one', extra: true } },
      { type: 'toString', payload: {} },
      null,
    ];
    for (const event of invalid) {
      await expectPublicationError(context.emit(event as never), 'INVALID_EXPERIENCE_EVENT');
    }
    expect(published).toEqual([]);
    // The refusal rejects the experience's promise; the Runtime keeps working.
    expect(instance.status).toBe('RUNNING');
  });

  it('copies the state as JSON: changing the object afterwards does not change what was published', async () => {
    const { context, published } = await running();
    const state = { round: 1, players: ['p1'] };
    await context.updateState(state);
    state.round = 2;
    state.players.push('p2');
    expect(published).toEqual([
      { target: 'state', value: { stateVersion: 1, state: { round: 1, players: ['p1'] } } },
    ]);
  });

  it('refuses a state that is not JSON without publishing and without spending a version', async () => {
    const { context, published } = await running();
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    for (const state of [undefined, 10n, cyclic, () => 1]) {
      await expectPublicationError(context.updateState(state), 'INVALID_EXPERIENCE_STATE');
      await expectPublicationError(
        context.updateParticipantState('p1', state),
        'INVALID_EXPERIENCE_STATE',
      );
    }
    await context.updateState(null);
    expect(published).toEqual([{ target: 'state', value: { stateVersion: 1, state: null } }]);
  });

  it('the version is unique and increasing across the public and private states', async () => {
    const { context, published } = await running();
    await context.updateState({ round: 1 });
    await context.updateParticipantState('p1', { balance: 200 });
    await context.updateParticipantState('p2', { balance: 160 });
    await context.updateState({ round: 2 });
    expect(
      published.map((entry) => [
        entry.target,
        (entry.value as { stateVersion: number }).stateVersion,
      ]),
    ).toEqual([
      ['state', 1],
      ['private:p1', 2],
      ['private:p2', 3],
      ['state', 4],
    ]);
  });

  it('refuses private state without a participant identifier', async () => {
    const { context, published } = await running();
    await expectPublicationError(context.updateParticipantState('', {}), 'UNKNOWN_PARTICIPANT');
    await expectPublicationError(
      context.updateParticipantState(undefined as never, {}),
      'UNKNOWN_PARTICIPANT',
    );
    expect(published).toEqual([]);
  });

  it('versioning is per instance: another room starts at version 1', async () => {
    const { load, probe, published } = setup();
    const a = load('room-a');
    const b = load('room-b');
    await a.initialize(participants);
    await b.initialize(participants);
    const [contextA, contextB] = probe.contexts;
    if (!contextA || !contextB) throw new Error('no context');
    await contextA.updateState({ room: 'a' });
    await contextA.updateState({ room: 'a' });
    await contextB.updateState({ room: 'b' });
    expect(published.map((entry) => entry.value)).toEqual([
      { stateVersion: 1, state: { room: 'a' } },
      { stateVersion: 2, state: { room: 'a' } },
      { stateVersion: 1, state: { room: 'b' } },
    ]);
  });
});

describe('ExperienceRuntimeInstance: state stored for the snapshot', () => {
  async function running() {
    const ctx = setup();
    const instance = ctx.load();
    await instance.initialize(participants);
    await instance.start();
    const context = ctx.probe.contexts[0];
    if (!context) throw new Error('no context');
    return { ...ctx, instance, context };
  }

  it('before any state, the snapshot carries the key, the status, version 0, null state and the configuration', async () => {
    const { load } = setup();
    const instance = load();
    expect(instance.snapshot()).toEqual({
      key: 'vuoo.probe',
      status: 'LOADED',
      stateVersion: 0,
      state: null,
      configuration: { rounds: 3 },
    });
    await instance.initialize(participants);
    expect(instance.snapshot()?.status).toBe('READY');
    expect(instance.participantState('p1')).toBeUndefined();
  });

  it("stores the last public state and each participant's private state, with the current version", async () => {
    const { context, instance } = await running();
    await context.updateState({ round: 1 });
    await context.updateParticipantState('p1', { balance: 200 });
    await context.updateParticipantState('p2', { balance: 160 });
    await context.updateParticipantState('p1', { balance: 120 });
    expect(instance.snapshot()).toEqual({
      key: 'vuoo.probe',
      status: 'RUNNING',
      stateVersion: 4,
      state: { round: 1 },
      configuration: { rounds: 3 },
    });
    expect(instance.participantState('p1')).toEqual({ balance: 120 });
    expect(instance.participantState('p2')).toEqual({ balance: 160 });
    expect(instance.participantState('p3')).toBeUndefined();
  });

  it("the stored state is a copy: changing the experience's object does not alter it", async () => {
    const { context, instance } = await running();
    const state = { round: 1 };
    const balance = { balance: 200 };
    await context.updateState(state);
    await context.updateParticipantState('p1', balance);
    state.round = 9;
    balance.balance = 0;
    expect(instance.snapshot()?.state).toEqual({ round: 1 });
    expect(instance.participantState('p1')).toEqual({ balance: 200 });
  });

  it('the state is already stored when the destination receives the publication', async () => {
    const { context, instance, output } = await running();
    const seen: unknown[] = [];
    output.updateState = () => {
      seen.push(instance.snapshot()?.state);
      return Promise.resolve();
    };
    output.updateParticipantState = (participantId) => {
      seen.push(instance.participantState(participantId));
      return Promise.resolve();
    };
    await context.updateState({ round: 1 });
    await context.updateParticipantState('p1', { balance: 200 });
    expect(seen).toEqual([{ round: 1 }, { balance: 200 }]);
  });

  it('private state refused by the destination is not stored; the previous one comes back', async () => {
    const { context, instance, output } = await running();
    await context.updateParticipantState('p1', { balance: 200 });
    output.updateParticipantState = () => Promise.reject(new Error('outside the room'));
    await expect(context.updateParticipantState('p1', { balance: 0 })).rejects.toThrow();
    await expect(context.updateParticipantState('px', { balance: 0 })).rejects.toThrow();
    expect(instance.participantState('p1')).toEqual({ balance: 200 });
    expect(instance.participantState('px')).toBeUndefined();
  });

  it('state refused by the Runtime does not change the stored one', async () => {
    const { context, instance } = await running();
    await context.updateState({ round: 1 });
    await rejection(context.updateState(undefined));
    await rejection(context.updateParticipantState('p1', 10n));
    expect(instance.snapshot()).toMatchObject({ stateVersion: 1, state: { round: 1 } });
    expect(instance.participantState('p1')).toBeUndefined();
  });

  it('after STOP the final state stays in the snapshot; after DISPOSE there is no snapshot', async () => {
    const { context, instance } = await running();
    await context.updateState({ round: 3 });
    await context.updateParticipantState('p1', { balance: 40 });
    await instance.stop();
    expect(instance.snapshot()).toMatchObject({ status: 'STOPPED', state: { round: 3 } });
    expect(instance.participantState('p1')).toEqual({ balance: 40 });
    await instance.dispose();
    expect(instance.snapshot()).toBeNull();
    expect(instance.participantState('p1')).toBeUndefined();
  });

  it('each instance stores its own state', async () => {
    const { load, probe } = setup();
    const a = load('room-a');
    const b = load('room-b');
    await a.initialize(participants);
    await b.initialize(participants);
    const [contextA, contextB] = probe.contexts;
    if (!contextA || !contextB) throw new Error('no context');
    await contextA.updateState({ room: 'a' });
    await contextA.updateParticipantState('p1', { room: 'a' });
    expect(b.snapshot()).toMatchObject({ stateVersion: 0, state: null });
    expect(b.participantState('p1')).toBeUndefined();
    await contextB.updateState({ room: 'b' });
    expect(a.snapshot()?.state).toEqual({ room: 'a' });
  });
});

describe('ExperienceRuntimeInstance: containment of exceptions and deadlines (ADR-0007)', () => {
  // Short deadlines in the tests; the production values are those of ADR-0007.
  const timeouts = { commandMs: 30, lifecycleMs: 30 };

  async function running(roomId = 'room-a') {
    const ctx = setup({ timeouts });
    const instance = ctx.load(roomId);
    await instance.initialize(participants);
    await instance.start();
    return { ...ctx, instance };
  }

  async function expectTimeout(promise: Promise<unknown>, call: string, timeoutMs: number) {
    const error = await rejection(promise);
    expect(isExperienceTimeoutError(error)).toBe(true);
    expect(error).toMatchObject({ code: 'EXPERIENCE_TIMEOUT', call, timeoutMs });
  }

  it('the default deadlines are 2 s per command and 5 s per lifecycle step (ADR-0007)', () => {
    expect(RUNTIME_COMMAND_TIMEOUT_MS).toBe(2_000);
    expect(RUNTIME_LIFECYCLE_TIMEOUT_MS).toBe(5_000);
  });

  it('a command that does not respond exceeds the deadline, leads to STOPPED and does not freeze the instance queue', async () => {
    const { instance, probe } = await running();
    probe.hangOn.add('command');
    const hung = command();
    await expectTimeout(instance.handleCommand(hung), 'command', timeouts.commandMs);
    expect(instance.status).toBe('STOPPED');
    // The queue moved on: the following calls respond, and the exceeded deadline is not memorized.
    expect(await instance.handleCommand(hung)).toEqual({ ok: false, code: 'EXPERIENCE_NOT_READY' });
    await instance.dispose();
    expect(instance.disposed).toBe(true);
  });

  it('a synchronous exception from the experience is contained as a rejection', async () => {
    const { instance, probe } = await running();
    probe.throwOn.add('command');
    const error = await rejection(instance.handleCommand(command()));
    expect(error).toBeInstanceOf(Error);
    expect(isExperienceTimeoutError(error)).toBe(false);
    expect(instance.status).toBe('STOPPED');
  });

  it('what the experience publishes after failing is discarded', async () => {
    const { instance, probe, published } = await running();
    const context = probe.contexts[0];
    if (!context) throw new Error('no context');
    probe.hangOn.add('command');
    await expectTimeout(instance.handleCommand(command()), 'command', timeouts.commandMs);
    // The delayed call finishes and tries to publish: nothing reaches the destination or the snapshot.
    await context.emit({ type: 'probe.late', payload: {} });
    await context.updateState({ late: true });
    await context.updateParticipantState('p1', { late: true });
    expect(published).toEqual([]);
    expect(instance.snapshot()).toMatchObject({ status: 'STOPPED', stateVersion: 0, state: null });
  });

  it.each(['initialize', 'start'] as const)(
    '%s that does not respond exceeds the lifecycle deadline and leads to STOPPED',
    async (step) => {
      const { load, probe } = setup({ timeouts });
      const instance = load();
      probe.hangOn.add(step);
      if (step === 'start') await instance.initialize(participants);
      const started = step === 'start' ? instance.start() : instance.initialize(participants);
      await expectTimeout(started, step, timeouts.lifecycleMs);
      expect(instance.status).toBe('STOPPED');
      await expectInvalidOrder(instance.start(), 'start', 'STOPPED');
    },
  );

  it('pause and resume that do not respond exceed the deadline', async () => {
    const { instance, probe } = await running();
    probe.hangOn.add('pause');
    await expectTimeout(instance.pause(), 'pause', timeouts.lifecycleMs);
    expect(instance.status).toBe('STOPPED');
  });

  it('a presence notice that does not respond exceeds the deadline and leads to STOPPED', async () => {
    const { instance, probe } = await running();
    probe.hangOn.add('joined:p2');
    await expectTimeout(
      instance.participantJoined({ participantId: 'p2', nickname: 'Bia' }),
      'participant',
      timeouts.lifecycleMs,
    );
    expect(instance.status).toBe('STOPPED');
    // After the failure, presence is ignored (the instance is no longer active).
    await instance.participantLeft('p2');
    expect(probe.calls).not.toContain('left:p2');
  });

  it('STOP and DISPOSE that do not respond do not prevent discarding the instance', async () => {
    const { instance, probe } = await running();
    probe.hangOn.add('stop');
    probe.hangOn.add('dispose');
    // Both steps exceed the deadline; the rejection is the last one's, the DISPOSE.
    await expectTimeout(instance.dispose(), 'dispose', timeouts.lifecycleMs);
    expect(instance.disposed).toBe(true);
    expect(probe.calls.slice(-2)).toEqual(['stop', 'dispose']);
    expect(instance.snapshot()).toBeNull();
    await instance.dispose();
  });

  it('DISPOSE that does not respond after a normal STOP rejects with the deadline, and the instance is discarded', async () => {
    const { instance, probe } = await running();
    await instance.stop();
    probe.hangOn.add('dispose');
    await expectTimeout(instance.dispose(), 'dispose', timeouts.lifecycleMs);
    expect(instance.disposed).toBe(true);
  });

  it('QA-I07: a failure or deadline in one instance does not affect another room', async () => {
    const shared = setup({ timeouts });
    const a = shared.load('room-a');
    const b = shared.load('room-b');
    await a.initialize(participants);
    await b.initialize(participants);
    await a.start();
    await b.start();
    shared.probe.hangOn.add('command');
    const hung = a.handleCommand(command());
    await expect
      .poll(() => shared.probe.calls.filter((call) => call === 'command'))
      .toHaveLength(1);
    shared.probe.hangOn.delete('command');
    // While A waits for its deadline, B responds normally.
    expect(await b.handleCommand(command())).toEqual({ ok: true });
    await expectTimeout(hung, 'command', timeouts.commandMs);
    expect(a.status).toBe('STOPPED');
    expect(b.status).toBe('RUNNING');
    shared.probe.failOn.add('command');
    await rejection(b.handleCommand(command()));
    shared.probe.failOn.delete('command');
    expect(b.status).toBe('STOPPED');
    await a.dispose();
    await b.dispose();
  });
});
