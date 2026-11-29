import {
  experienceManifestSchema,
  experienceNamespace,
  isInExperienceNamespace,
  isSupportedSdkVersion,
  joinRefusal,
  SDK_VERSION,
  seatLimit,
  startRefusal,
  SUPPORTED_LOCALES,
  type Locale,
} from '@vuoo/contracts';
import { describe, expect, it } from 'vitest';

import { validateExperienceConfig } from '../configuration.js';
import {
  validateExperienceDefinition,
  type ExperienceActorRole,
  type ExperienceConfiguration,
  type ExperienceDefinition,
} from '../definition.js';
import { createExperienceRegistry } from '../registry.js';
import {
  isExperiencePublicationError,
  isExperienceRuntimeError,
  isExperienceTimeoutError,
  loadExperience,
  type ExperienceRuntimeInstance,
  type ExperienceRuntimeOutput,
  type RuntimeCommand,
  type RuntimeCommandOutcome,
  type RuntimeTimeouts,
} from '../runtime/index.js';
import type { CommandSender, Experience, ExperienceCommand, ExperienceContext } from '../types.js';
import { createTestContext } from './context.js';

/**
 * Sample command; the participant is `participant-1`, one of the initial ones, unless the suite says otherwise. A
 * `host` sample is sent by a host without a seat (ADR-0008).
 */
export interface ConformanceCommand {
  type: string;
  actor: ExperienceActorRole;
  payload: unknown;
}

export interface ConformanceOptions {
  /** At least one; the first is used in the lifecycle tests. */
  validConfigurations: [unknown, ...unknown[]];
  invalidConfigurations: unknown[];
  /**
   * Commands from an allowed actor with a valid payload, at least one for each declared type and one with the `host`
   * actor for each command that allows the host (empty only when the experience declares no commands;
   * ADR-0007, ADR-0008). Sent right after START by a
   * new participant, the Runtime must accept them; the experience's rule may refuse (e.g.
   * `COMMAND_NOT_ALLOWED`). Used in deduplication (QA-S04), published events (QA-S05), state
   * (QA-S06), isolation (QA-S07), presence (QA-S08) and deadlines (QA-S09).
   */
  validCommands: ConformanceCommand[];
  /** Declared commands whose payload the schema must refuse (QA-S03). */
  invalidCommands?: ConformanceCommand[];
}

const participants = [
  { participantId: 'participant-1', nickname: 'Ana' },
  { participantId: 'participant-2', nickname: 'Bia' },
];

/** Target of simultaneous participants per room in the MVP (docs/experience-sdk.md §15; docs/product.md). */
export const CONFORMANCE_CROWD_SIZE = 30;

/** Runtime refusals or deadline failures: a valid sample should never receive them. */
const RUNTIME_REJECTION = /^(INVALID_EXPERIENCE_COMMAND|FORBIDDEN|EXPERIENCE_NOT_READY)$/;

/**
 * Conformance suite of docs/experience-sdk.md §15 (QA-S01 to S10, docs/testing.md §6.2). Registers the tests in Vitest;
 * call it at the top level of an experience's `*.test.ts` file.
 * Items that depend on experience data not provided (e.g. `validCommands`) appear as pending.
 */
export function runExperienceConformance<TConfig extends ExperienceConfiguration>(
  definition: ExperienceDefinition<TConfig>,
  options: ConformanceOptions,
): void {
  const key = definition.manifest.key;
  const namespace = experienceNamespace(key);

  async function initialized(locale: Locale = definition.manifest.locales[0] ?? 'en-GB') {
    const config = validateExperienceConfig(definition, options.validConfigurations[0]);
    if (!config.ok) throw new Error(`valid configuration refused: ${config.fields.join(', ')}`);
    const instance = definition.create();
    const { context, recorded } = createTestContext({
      configuration: config.config,
      participants,
      capabilities: definition.manifest.capabilities,
      locale,
    });
    await instance.initialize(context);
    return { instance, recorded };
  }

  const discard: ExperienceRuntimeOutput = {
    emit: () => Promise.resolve(),
    updateState: () => Promise.resolve(),
    updateParticipantState: () => Promise.resolve(),
  };

  /**
   * Same definition, with the join notice replaced by a failure (exception or a call that never
   * responds). The notice exists in any experience, with or without declared commands (QA-S09).
   */
  function failingOnJoin(failure: 'throw' | 'hang'): {
    definition: ExperienceDefinition;
    disposed: () => boolean;
  } {
    let disposed = false;
    const wrapped: ExperienceDefinition = {
      ...(definition as unknown as ExperienceDefinition),
      create: () => {
        const experience = definition.create();
        const dispose = experience.dispose.bind(experience);
        experience.participantJoined = () =>
          failure === 'throw'
            ? Promise.reject(new Error('conformance failure'))
            : new Promise<void>(() => undefined);
        experience.dispose = async () => {
          await dispose();
          disposed = true;
        };
        return experience;
      },
    };
    return { definition: wrapped, disposed: () => disposed };
  }

  /** Same definition, recording the commands the Runtime let through to the experience. */
  function counted(): {
    definition: ExperienceDefinition;
    calls: () => number;
    received: ExperienceCommand[];
  } {
    const received: ExperienceCommand[] = [];
    const wrapped: ExperienceDefinition = {
      ...(definition as unknown as ExperienceDefinition),
      create: () => {
        const experience = definition.create();
        const handleCommand = experience.handleCommand.bind(experience);
        experience.handleCommand = (command) => {
          received.push(command);
          return handleCommand(command);
        };
        return experience;
      },
    };
    return { definition: wrapped, calls: () => received.length, received };
  }

  /** Rights of a connection that sends as `role` (ADR-0008): a seat without host rights, or a host without a seat. */
  function senderFor(role: ExperienceActorRole, participantId: string): CommandSender {
    return role === 'host'
      ? { participantId: null, isHost: true }
      : { participantId, isHost: false };
  }

  let commandCounter = 0;
  function commandOf(
    sample: ConformanceCommand,
    commandId?: string,
    participantId = 'participant-1',
    sender: CommandSender = senderFor(sample.actor, participantId),
  ): RuntimeCommand {
    return {
      type: sample.type,
      commandId: commandId ?? `conformance-${String(++commandCounter)}`,
      sender,
      payload: sample.payload,
    };
  }

  const samples = options.validCommands;
  const participantSamples = samples.filter((sample) => sample.actor === 'participant');

  /** Outcome of a valid sample: may be a refusal by the experience's rule, never by the Runtime. */
  function expectAccepted(outcome: RuntimeCommandOutcome, sample: ConformanceCommand): void {
    expect(outcome, `${sample.type} accepted by Runtime validation`).not.toMatchObject({
      code: expect.stringMatching(RUNTIME_REJECTION) as string,
    });
  }

  /** Runtime output that records everything the instance publishes. */
  function recording() {
    const events: { type: string; payload: unknown }[] = [];
    const states: unknown[] = [];
    const privates: { participantId: string; state: unknown }[] = [];
    const output: ExperienceRuntimeOutput = {
      emit: (event) => {
        events.push(event);
        return Promise.resolve();
      },
      updateState: (update) => {
        states.push(update.state);
        return Promise.resolve();
      },
      updateParticipantState: (participantId, update) => {
        privates.push({ participantId, state: update.state });
        return Promise.resolve();
      },
    };
    return { output, events, states, privates };
  }

  /** Instance loaded by the in-process Runtime, as the server will do. */
  function loaded(
    roomId = 'room-conformance',
    loadedDefinition: ExperienceDefinition = definition,
    output: ExperienceRuntimeOutput = discard,
    timeouts?: Partial<RuntimeTimeouts>,
  ): ExperienceRuntimeInstance {
    const result = loadExperience({
      registry: createExperienceRegistry([loadedDefinition]),
      key,
      configuration: options.validConfigurations[0],
      locale: loadedDefinition.manifest.locales[0] ?? 'en-GB',
      roomId,
      roomSessionId: `${roomId}-session`,
      experienceInstanceId: `${roomId}-instance`,
      output,
      ...(timeouts ? { timeouts } : {}),
    });
    if (!result.ok) throw new Error(`LOAD refused: ${result.code}`);
    return result.instance;
  }

  describe(`conformance of experience ${key} (docs/experience-sdk.md §15)`, () => {
    it('QA-S01: valid manifest', () => {
      expect(validateExperienceDefinition(definition)).toEqual({ ok: true });
    });

    it('QA-S01: presentation coherence: a display entrypoint if, and only if, the presentation uses the big screen (ADR-0008)', () => {
      const { presentation, entrypoints } = definition.manifest;
      expect(entrypoints.display !== undefined, 'display entrypoint').toBe(
        presentation.display !== 'none',
      );
      expect(entrypoints.controller, 'controller entrypoint').toBeTruthy();
      // The opposite presentation is refused at registration with the field named (INVALID_MANIFEST).
      const flipped = {
        ...definition.manifest,
        presentation: { display: presentation.display === 'none' ? 'required' : 'none' },
      };
      const refused = experienceManifestSchema.safeParse(flipped);
      expect(refused.success).toBe(false);
      expect(refused.error?.issues.map((issue) => issue.path.join('.'))).toContain(
        'entrypoints.display',
      );
    });

    it('QA-S01: a start by hand follows the presentation (ADR-0008)', () => {
      const { presentation } = definition.manifest;
      expect(startRefusal({ display: presentation.display, displayConnected: true })).toBeNull();
      expect(startRefusal({ display: presentation.display, displayConnected: false })).toBe(
        presentation.display === 'required' ? 'DISPLAY_NOT_CONNECTED' : null,
      );
    });

    it('QA-S01: accepts valid configurations and refuses invalid ones with field paths only', () => {
      for (const raw of options.validConfigurations) {
        expect(validateExperienceConfig(definition, raw).ok, JSON.stringify(raw)).toBe(true);
      }
      for (const raw of options.invalidConfigurations) {
        const result = validateExperienceConfig(definition, raw);
        expect(result.ok, JSON.stringify(raw)).toBe(false);
        if (!result.ok) {
          expect(result.code).toBe('INVALID_CONFIGURATION');
          expect(result.fields.length).toBeGreaterThan(0);
        }
      }
    });

    it('QA-S01: initializes in every locale the manifest declares, and the Runtime refuses another', async () => {
      for (const locale of definition.manifest.locales) {
        const { instance } = await initialized(locale);
        await instance.dispose();
      }
      const unsupported = SUPPORTED_LOCALES.find(
        (locale) => !definition.manifest.locales.includes(locale),
      );
      if (unsupported) {
        const result = loadExperience({
          registry: createExperienceRegistry([definition]),
          key,
          configuration: options.validConfigurations[0],
          locale: unsupported,
          roomId: 'room-locale',
          roomSessionId: 'room-locale-session',
          experienceInstanceId: 'room-locale-instance',
          output: discard,
        });
        expect(result).toEqual({ ok: false, code: 'LOCALE_NOT_SUPPORTED' });
      }
    });

    it('QA-S02: initialize → start → stop → dispose cycle, with idempotent stop and dispose', async () => {
      const { instance } = await initialized();
      await instance.start();
      await instance.stop();
      await instance.stop();
      await instance.dispose();
      await instance.dispose();
    });

    it('QA-S02: through the Runtime, an invalid order is refused and the full cycle ends in DISPOSE', async () => {
      const instance = loaded();
      for (const call of [() => instance.start(), () => instance.stop()]) {
        const error: unknown = await call().then(
          () => undefined,
          (rejected: unknown) => rejected,
        );
        expect(isExperienceRuntimeError(error), 'INVALID_STATE_TRANSITION').toBe(true);
      }
      await instance.initialize(participants);
      await instance.start();
      expect(instance.status).toBe('RUNNING');
      await instance.stop();
      await instance.dispose();
      expect(instance.disposed).toBe(true);
    });

    it('QA-S02: declares pause and resume when the pause capability is declared', () => {
      const instance = definition.create();
      const pausable = definition.manifest.capabilities.includes('pause');
      expect(typeof instance.pause === 'function', 'pause').toBe(pausable);
      expect(typeof instance.resume === 'function', 'resume').toBe(pausable);
    });

    it('QA-S03: through the Runtime, refuses a type outside the namespace or undeclared, a disallowed role and an invalid payload without calling the experience', async () => {
      const probe = counted();
      const instance = loaded('room-conformance', probe.definition);
      await instance.initialize(participants);
      await instance.start();
      const rejected: { sample: ConformanceCommand; code: string }[] = [
        {
          sample: { type: 'conformance.other.command', actor: 'participant', payload: {} },
          code: 'INVALID_EXPERIENCE_COMMAND',
        },
        {
          sample: { type: `${namespace}.conformance.unknown`, actor: 'participant', payload: {} },
          code: 'INVALID_EXPERIENCE_COMMAND',
        },
        ...(options.invalidCommands ?? []).map((sample) => ({
          sample,
          code: 'INVALID_EXPERIENCE_COMMAND',
        })),
      ];
      for (const [type, declaration] of Object.entries(definition.commands)) {
        for (const role of ['participant', 'host'] as const) {
          if (!declaration.actors.includes(role)) {
            rejected.push({ sample: { type, actor: role, payload: {} }, code: 'FORBIDDEN' });
          }
        }
      }
      for (const { sample, code } of rejected) {
        expect(
          await instance.handleCommand(commandOf(sample)),
          `${sample.type} (${sample.actor})`,
        ).toEqual({
          ok: false,
          code,
        });
      }
      expect(probe.calls(), 'chamadas a handleCommand').toBe(0);
      await instance.dispose();
    });

    it('QA-S04: there is a valid sample of each declared command, and only of declared commands', () => {
      const declared = Object.keys(definition.commands);
      const sampled = new Set(samples.map((sample) => sample.type));
      for (const sample of samples) expect(declared, sample.type).toContain(sample.type);
      for (const type of declared) expect(sampled.has(type), `sample of ${type}`).toBe(true);
    });

    it('QA-S03: host commands: an example with the host actor for each, accepted from a host without a seat and from a participant with host rights, refused from a participant without them (ADR-0008)', async () => {
      const hostTypes = Object.entries(definition.commands)
        .filter(([, declaration]) => declaration.actors.includes('host'))
        .map(([type]) => type);
      const hostSamples = samples.filter((sample) => sample.actor === 'host');
      for (const type of hostTypes) {
        expect(
          hostSamples.some((sample) => sample.type === type),
          `host sample of ${type}`,
        ).toBe(true);
      }
      const probe = counted();
      const instance = loaded('room-conformance', probe.definition);
      await instance.initialize(participants);
      await instance.start();
      for (const sample of hostSamples) {
        expectAccepted(await instance.handleCommand(commandOf(sample)), sample);
        const owner = { participantId: 'participant-1', isHost: true };
        expectAccepted(
          await instance.handleCommand(commandOf(sample, undefined, 'participant-1', owner)),
          sample,
        );
        const declaration = definition.commands[sample.type];
        if (declaration && !declaration.actors.includes('participant')) {
          const guest = { participantId: 'participant-2', isHost: false };
          expect(
            await instance.handleCommand(commandOf(sample, undefined, 'participant-2', guest)),
            `${sample.type} from a participant without host rights`,
          ).toEqual({ ok: false, code: 'FORBIDDEN' });
        }
      }
      // A participant with host rights sends a host-only command as the host, never with its participant id.
      for (const command of probe.received) {
        const declaration = definition.commands[command.type];
        if (declaration && !declaration.actors.includes('participant')) {
          expect(command.actor, command.type).toEqual({ role: 'host' });
        }
      }
      await instance.dispose();
    });

    it('QA-S04: through the Runtime, resending the same commandId gets the same outcome without reaching the experience again', async () => {
      const probe = counted();
      const instance = loaded('room-conformance', probe.definition);
      await instance.initialize(participants);
      await instance.start();
      for (const [index, sample] of samples.entries()) {
        const command = commandOf(sample, `conformance-dedup-${String(index)}`);
        const first = await instance.handleCommand(command);
        expectAccepted(first, sample);
        expect(await instance.handleCommand(command), sample.type).toEqual(first);
      }
      expect(probe.calls()).toBe(samples.length);
      await instance.dispose();
    });

    it('QA-S05: publishes only declared events, in its own namespace and with a valid payload', async () => {
      const { instance, recorded } = await initialized();
      await instance.start();
      await instance.stop();
      await instance.dispose();
      for (const event of recorded.events) {
        expect(isInExperienceNamespace(key, event.type), event.type).toBe(true);
        const declaration = Object.hasOwn(definition.events, event.type)
          ? definition.events[event.type]
          : undefined;
        expect(declaration, `${event.type} declared in events`).toBeDefined();
        expect(declaration?.payload.safeParse(event.payload).success, event.type).toBe(true);
      }
    });

    it('QA-S05: through the Runtime, valid commands only publish declared events with a valid payload', async () => {
      const recorder = recording();
      const instance = loaded('room-conformance', definition, recorder.output);
      await instance.initialize(participants);
      await instance.start();
      // An event refused by the Runtime fails the command (ExperiencePublicationError), so the loop would fail.
      for (const sample of samples)
        expectAccepted(await instance.handleCommand(commandOf(sample)), sample);
      for (const event of recorder.events) {
        expect(isInExperienceNamespace(key, event.type), event.type).toBe(true);
        const declaration = Object.hasOwn(definition.events, event.type)
          ? definition.events[event.type]
          : undefined;
        expect(declaration?.payload.safeParse(event.payload).success, event.type).toBe(true);
      }
      expect(instance.status).toBe('RUNNING');
      await instance.dispose();
    });

    it('QA-S05: through the Runtime, an event outside the namespace or undeclared is refused without being published', async () => {
      const published: unknown[] = [];
      let captured: ExperienceContext | undefined;
      const capturing: ExperienceDefinition = {
        ...(definition as unknown as ExperienceDefinition),
        create: () => {
          const experience = definition.create() as unknown as Experience;
          const initialize = experience.initialize.bind(experience);
          experience.initialize = (context) => {
            captured = context;
            return initialize(context);
          };
          return experience;
        },
      };
      const instance = loaded('room-conformance', capturing, {
        ...discard,
        emit: (event) => {
          published.push(event);
          return Promise.resolve();
        },
      });
      await instance.initialize(participants);
      await instance.start();
      if (!captured) throw new Error('context not captured');
      const before = published.length;
      for (const type of ['conformance.other.event', `${namespace}.conformance.unknown`]) {
        const error: unknown = await captured.emit({ type, payload: {} }).then(
          () => undefined,
          (rejected: unknown) => rejected,
        );
        expect(isExperiencePublicationError(error), type).toBe(true);
      }
      expect(published.length).toBe(before);
      await instance.dispose();
    });

    it('QA-S07: each session receives a new instance', () => {
      expect(definition.create()).not.toBe(definition.create());
    });

    it('QA-S07: through the Runtime, ending one room instance does not affect another', async () => {
      const a = loaded('room-a');
      const b = loaded('room-b');
      await a.initialize(participants);
      await b.initialize(participants);
      await a.start();
      await b.start();
      await a.dispose();
      expect(b.status).toBe('RUNNING');
      await b.dispose();
    });

    it('QA-S07: through the Runtime, commands and presence in one room do not change the state of another', async () => {
      const a = loaded('room-a');
      const b = loaded('room-b');
      await a.initialize(participants);
      await b.initialize(participants);
      await a.start();
      await b.start();
      const ids = [
        ...participants.map((participant) => participant.participantId),
        'participant-3',
      ];
      const before = {
        snapshot: b.snapshot(),
        privates: ids.map((participantId) => b.participantState(participantId)),
      };
      for (const sample of samples)
        expectAccepted(await a.handleCommand(commandOf(sample)), sample);
      await a.participantJoined({ participantId: 'participant-3', nickname: 'Caio' });
      await a.participantLeft('participant-2');
      expect(b.snapshot()).toEqual(before.snapshot);
      expect(ids.map((participantId) => b.participantState(participantId))).toEqual(
        before.privates,
      );
      await a.dispose();
      await b.dispose();
    });

    it('QA-S08: through the Runtime, participant join, disconnect, reconnect and leave', async () => {
      const instance = loaded();
      await instance.initialize(participants);
      await instance.start();
      const newcomer = { participantId: 'participant-3', nickname: 'Caio' };
      await instance.participantJoined(newcomer);
      await instance.participantDisconnected(newcomer.participantId);
      await instance.participantReconnected(newcomer);
      await instance.participantLeft(newcomer.participantId);
      expect(instance.status).toBe('RUNNING');
      await instance.dispose();
    });

    it('QA-S08: an open room accepts joining while a seat is free, players.max caps the seats (ADR-0008)', () => {
      const facts = { participantCount: 0, seatLimit: seatLimit(definition.manifest, 100) };
      expect(joinRefusal(facts)).toBeNull();
      expect(
        joinRefusal({ ...facts, participantCount: facts.seatLimit }),
        'players.max caps the seats',
      ).toBe('ROOM_FULL');
    });

    it('QA-S08: through the Runtime, whoever joins while the experience is running can already send commands', async () => {
      // Every experience receives newcomers while running (ADR-0008).
      const instance = loaded();
      await instance.initialize(participants);
      await instance.start();
      await instance.participantJoined({ participantId: 'participant-3', nickname: 'Caio' });
      for (const sample of participantSamples) {
        expectAccepted(
          await instance.handleCommand(commandOf(sample, undefined, 'participant-3')),
          sample,
        );
      }
      expect(instance.status).toBe('RUNNING');
      await instance.dispose();
    });

    it('QA-S08: through the Runtime, disconnect and reconnect preserve the private state and the participant keeps playing', async () => {
      const instance = loaded();
      await instance.initialize(participants);
      await instance.start();
      for (const sample of participantSamples) {
        expectAccepted(await instance.handleCommand(commandOf(sample)), sample);
      }
      const participant = { participantId: 'participant-1', nickname: 'Ana' };
      const before = instance.participantState(participant.participantId);
      await instance.participantDisconnected(participant.participantId);
      await instance.participantReconnected(participant);
      // The reconnection snapshot carries the same private state: coming back does not reset the participant.
      expect(instance.participantState(participant.participantId)).toEqual(before);
      for (const sample of participantSamples) {
        expectAccepted(await instance.handleCommand(commandOf(sample)), sample);
      }
      expect(instance.status).toBe('RUNNING');
      await instance.dispose();
    });

    it('QA-S08: through the Runtime, whoever left no longer receives private state', async () => {
      const recorder = recording();
      const instance = loaded('room-conformance', definition, recorder.output);
      await instance.initialize(participants);
      await instance.start();
      await instance.participantLeft('participant-2');
      const before = recorder.privates.length;
      for (const sample of samples) {
        expectAccepted(await instance.handleCommand(commandOf(sample)), sample);
      }
      await instance.participantJoined({ participantId: 'participant-3', nickname: 'Caio' });
      const after = recorder.privates.slice(before).map((update) => update.participantId);
      expect(after, 'private state after leaving').not.toContain('participant-2');
      expect(instance.status).toBe('RUNNING');
      await instance.dispose();
    });

    it('QA-X09: through the Runtime, whoever left vanishes from the public state (ADR-0012)', async () => {
      const instance = loaded();
      await instance.initialize(participants);
      await instance.start();
      const newcomer = { participantId: 'participant-3', nickname: 'Caio' };
      await instance.participantJoined(newcomer);
      for (const sample of samples)
        expectAccepted(await instance.handleCommand(commandOf(sample)), sample);
      await instance.participantLeft('participant-2');
      await instance.participantLeft(newcomer.participantId);
      const published = JSON.stringify(instance.snapshot()?.state);
      for (const gone of ['participant-2', 'Bia', newcomer.participantId, newcomer.nickname])
        expect(published, `public state after ${gone} left`).not.toContain(gone);
      expect(instance.status).toBe('RUNNING');
      await instance.dispose();
    });

    it(`QA-S08: through the Runtime, ${String(CONFORMANCE_CROWD_SIZE)} simultaneous participants in the same room (target of docs/experience-sdk.md §15)`, async () => {
      const crowd = Array.from({ length: CONFORMANCE_CROWD_SIZE }, (_, index) => ({
        participantId: `participant-${String(index + 1)}`,
        nickname: `Player ${String(index + 1)}`,
      }));
      const recorder = recording();
      const instance = loaded('room-crowd', definition, recorder.output);
      await instance.initialize(crowd);
      await instance.start();
      // Everyone sends at the same time; the Runtime queues per instance and no refusal comes from it.
      const sent = crowd.flatMap((participant) =>
        participantSamples.map(async (sample, index) => {
          const command = commandOf(
            sample,
            `crowd-${participant.participantId}-${String(index)}`,
            participant.participantId,
          );
          expectAccepted(await instance.handleCommand(command), sample);
        }),
      );
      await Promise.all(sent);
      for (const sample of samples.filter((candidate) => candidate.actor === 'host')) {
        expectAccepted(await instance.handleCommand(commandOf(sample)), sample);
      }
      const known = new Set(crowd.map((participant) => participant.participantId));
      for (const update of recorder.privates) {
        expect(known.has(update.participantId), update.participantId).toBe(true);
      }
      expect(instance.status).toBe('RUNNING');
      await instance.dispose();
    });

    it('QA-S10: sdkVersion compatible with the platform SDK', () => {
      expect(isSupportedSdkVersion(definition.manifest.sdkVersion, SDK_VERSION)).toBe(true);
    });

    it('QA-S06: through the Runtime, the snapshot carries the last published state, public and private', async () => {
      let lastPublic: { stateVersion: number; state: unknown } | undefined;
      const lastPrivate = new Map<string, unknown>();
      let version = 0;
      const instance = loaded('room-conformance', definition, {
        ...discard,
        updateState: (update) => {
          lastPublic = update;
          version = Math.max(version, update.stateVersion);
          return Promise.resolve();
        },
        updateParticipantState: (participantId, update) => {
          lastPrivate.set(participantId, update.state);
          version = Math.max(version, update.stateVersion);
          return Promise.resolve();
        },
      });
      await instance.initialize(participants);
      await instance.start();
      for (const sample of samples) {
        await instance.handleCommand(commandOf(sample));
      }
      const check = () => {
        const snapshot = instance.snapshot();
        expect(snapshot).toMatchObject({ key, stateVersion: version });
        expect(snapshot?.state).toEqual(lastPublic?.state ?? null);
        for (const participant of [...participants, { participantId: 'participant-x' }]) {
          expect(instance.participantState(participant.participantId)).toEqual(
            lastPrivate.get(participant.participantId),
          );
        }
      };
      check();
      await instance.stop();
      check();
      await instance.dispose();
      expect(instance.snapshot()).toBeNull();
    });
    it.each(['throw', 'hang'] as const)(
      'QA-S09: through the Runtime, a failure (%s) of the experience is contained: STOPPED, publication discarded, DISPOSE still called, other room intact',
      async (failure) => {
        const published: unknown[] = [];
        const record: ExperienceRuntimeOutput = {
          emit: (event) => {
            published.push(event);
            return Promise.resolve();
          },
          updateState: (update) => {
            published.push(update);
            return Promise.resolve();
          },
          updateParticipantState: (_participantId, update) => {
            published.push(update);
            return Promise.resolve();
          },
        };
        const timeouts = { commandMs: 50, lifecycleMs: 50 };
        const failing = failingOnJoin(failure);
        const broken = loaded('room-broken', failing.definition, record, timeouts);
        const healthy = loaded('room-healthy');
        await broken.initialize(participants);
        await healthy.initialize(participants);
        await broken.start();
        await healthy.start();
        const before = published.length;

        const error: unknown = await broken
          .participantJoined({ participantId: 'participant-3', nickname: 'Caio' })
          .then(
            () => undefined,
            (caught: unknown) => caught,
          );
        expect(error).toBeInstanceOf(Error);
        expect(isExperienceTimeoutError(error)).toBe(failure === 'hang');
        expect(broken.status).toBe('STOPPED');
        // Commands after the failure do not reach the experience.
        for (const sample of samples) {
          expect(await broken.handleCommand(commandOf(sample))).toEqual({
            ok: false,
            code: 'EXPERIENCE_NOT_READY',
          });
        }
        expect(healthy.status).toBe('RUNNING');
        await broken.dispose();
        expect(failing.disposed()).toBe(true);
        expect(broken.disposed).toBe(true);
        expect(published.length).toBe(before);
        await healthy.dispose();
      },
    );

    it('QA-S09: through the Runtime, the experience lifecycle fits within the ADR-0007 deadlines', async () => {
      // With the default deadlines (5 s per step, 2 s per command), no call exceeds its deadline.
      const instance = loaded();
      await instance.initialize(participants);
      await instance.start();
      for (const sample of samples) {
        await instance.handleCommand(commandOf(sample));
      }
      await instance.participantJoined({ participantId: 'participant-3', nickname: 'Caio' });
      await instance.stop();
      await instance.dispose();
      expect(instance.disposed).toBe(true);
    });
  });
}
