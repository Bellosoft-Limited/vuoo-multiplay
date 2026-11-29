import {
  isInExperienceNamespace,
  type ErrorCode,
  type ExperienceManifest,
  type ExperienceStatus,
  type Locale,
} from '@vuoo/contracts';

import { validateExperienceConfig } from '../configuration.js';
import type {
  ExperienceCommandDefinitions,
  ExperienceConfiguration,
  ExperienceEventDefinitions,
} from '../definition.js';
import { isExperienceError, type ExperienceRejectionCode } from '../errors.js';
import type { ExperienceRegistry } from '../registry.js';
import type {
  CommandSender,
  Experience,
  ExperienceActor,
  ExperienceCommand,
  ExperienceContext,
  ExperienceEventInput,
  ParticipantInfo,
} from '../types.js';

/**
 * State already copied as JSON by the Runtime, with the instance version (ADR-0007): a single counter,
 * increasing, shared by the public state and the private ones.
 */
export interface ExperienceStateUpdate {
  stateVersion: number;
  state: unknown;
}

/**
 * Destination of what the experience publishes through the context, already verified by the Runtime (ADR-0007).
 * The server connects it to the LiveRoom (`createRuntimeOutput`); the experience never receives this reference,
 * only the context functions (docs/experience-sdk.md §7; docs/stack.md §8). `eventId` and `sequence` belong to the LiveRoom.
 */
export interface ExperienceRuntimeOutput {
  /** Declared type and payload normalized by the event schema. */
  emit(event: ExperienceEventInput): Promise<void>;
  updateState(update: ExperienceStateUpdate): Promise<void>;
  /** Rejects with `UNKNOWN_PARTICIPANT` when the participant is not in the room. */
  updateParticipantState(participantId: string, update: ExperienceStateUpdate): Promise<void>;
}

/**
 * Publication refused by the Runtime (ADR-0007): event outside the namespace, undeclared or with a payload
 * outside the schema (`INVALID_EXPERIENCE_EVENT`); state that is not JSON (`INVALID_EXPERIENCE_STATE`);
 * private state of a participant not in the room (`UNKNOWN_PARTICIPANT`). Nothing is published, and the
 * context's promise rejects: it is a programming error in the experience, it never reaches the client.
 */
export class ExperiencePublicationError extends Error {
  readonly code: 'INVALID_EXPERIENCE_EVENT' | 'INVALID_EXPERIENCE_STATE' | 'UNKNOWN_PARTICIPANT';

  constructor(code: ExperiencePublicationError['code'], detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'ExperiencePublicationError';
    this.code = code;
  }
}

export function isExperiencePublicationError(error: unknown): error is ExperiencePublicationError {
  return error instanceof ExperiencePublicationError;
}

/**
 * Public state of the instance for the snapshot (docs/realtime-protocol.md §10). `stateVersion` is the current
 * version of the instance, which also covers the private states already published; `state` is `null` until the first
 * `updateState`.
 */
export interface ExperienceRuntimeSnapshot {
  key: string;
  status: ExperienceStatus;
  stateVersion: number;
  state: unknown;
  /** Normalized configuration of the instance; goes to all screens through the snapshot (ADR-0009). */
  configuration: unknown;
}

export interface LoadExperienceOptions {
  registry: ExperienceRegistry;
  key: string;
  /** Configuration stored in the room; validated again by the `configurationSchema` before INITIALIZE (05 §11). */
  configuration: unknown;
  roomId: string;
  roomSessionId: string;
  experienceInstanceId: string;
  /** Locale of the room, read by the server from the room record (ADR-0011). */
  locale: Locale;
  output: ExperienceRuntimeOutput;
  now?: () => Date;
  /** Deadlines for calls to the experience; the default is the one in ADR-0007. Tests use short deadlines. */
  timeouts?: Partial<RuntimeTimeouts>;
}

/** Deadline of each `handleCommand` call (ADR-0007). */
export const RUNTIME_COMMAND_TIMEOUT_MS = 2_000;
/** Deadline of each lifecycle call and each presence notice (ADR-0007). */
export const RUNTIME_LIFECYCLE_TIMEOUT_MS = 5_000;

export interface RuntimeTimeouts {
  commandMs: number;
  lifecycleMs: number;
}

export type LoadExperienceResult =
  | { ok: true; instance: ExperienceRuntimeInstance }
  | { ok: false; code: 'EXPERIENCE_NOT_FOUND' | 'LOCALE_NOT_SUPPORTED' }
  | { ok: false; code: 'INVALID_CONFIGURATION'; fields: string[] };

export type ExperienceLifecycleAction =
  'initialize' | 'start' | 'pause' | 'resume' | 'stop' | 'dispose';

/** What was refused: a lifecycle step or a presence notice before INITIALIZE. */
export type ExperienceRuntimeAction = ExperienceLifecycleAction | 'participant';

/** Call outside the lifecycle order (docs/domain-model.md §8; docs/experience-sdk.md §5). Does not reach the client with details. */
export class ExperienceRuntimeError extends Error {
  readonly code = 'INVALID_STATE_TRANSITION' as const;
  readonly action: ExperienceRuntimeAction;
  readonly from: ExperienceStatus | 'DISPOSED';

  constructor(action: ExperienceRuntimeAction, from: ExperienceStatus | 'DISPOSED') {
    super(`Invalid transition: ${action} in ${from}`);
    this.name = 'ExperienceRuntimeError';
    this.action = action;
    this.from = from;
  }
}

export function isExperienceRuntimeError(error: unknown): error is ExperienceRuntimeError {
  return error instanceof ExperienceRuntimeError;
}

/** Experience call contained by the Runtime: a lifecycle step, a command or a notice. */
export type ExperienceCallKind = ExperienceLifecycleAction | 'command' | 'participant';

/**
 * The experience did not respond within the deadline (ADR-0007). The instance has already gone to
 * STOPPED and whatever the delayed call still publishes is discarded. The server answers the command with
 * `EXPERIENCE_TIMEOUT`; the message does not reach the client.
 */
export class ExperienceTimeoutError extends Error {
  readonly code = 'EXPERIENCE_TIMEOUT' as const;
  readonly call: ExperienceCallKind;
  readonly timeoutMs: number;

  constructor(call: ExperienceCallKind, timeoutMs: number) {
    super(`The experience did not respond to ${call} within ${String(timeoutMs)} ms`);
    this.name = 'ExperienceTimeoutError';
    this.call = call;
    this.timeoutMs = timeoutMs;
  }
}

export function isExperienceTimeoutError(error: unknown): error is ExperienceTimeoutError {
  return error instanceof ExperienceTimeoutError;
}

// Global timers of Node and the browser. The SDK compiles only with the ES lib (no Node or DOM types),
// so we declare here the minimum used by the call deadline.
declare function setTimeout(callback: () => void, ms: number): unknown;
declare function clearTimeout(handle: unknown): void;

/**
 * Runs the experience call with a deadline (docs/stack.md §8: `Promise.race`). A synchronous exception becomes a
 * rejection; the timer is always cleared. The losing promise keeps a handler, so there is no stray rejection.
 */
async function withTimeout(
  kind: ExperienceCallKind,
  timeoutMs: number,
  call: () => Promise<void> | undefined,
): Promise<void> {
  let timer: unknown;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new ExperienceTimeoutError(kind, timeoutMs));
    }, timeoutMs);
  });
  try {
    await Promise.race([
      new Promise<void>((resolve) => {
        resolve(call());
      }),
      deadline,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Refusals made by the Runtime itself, before calling the experience (ADR-0007): type outside the namespace,
 * undeclared or with a payload outside the schema (`INVALID_EXPERIENCE_COMMAND`); a sender without the rights of
 * any role declared for the command (`FORBIDDEN`).
 */
export type RuntimeRejectionCode = Extract<ErrorCode, 'INVALID_EXPERIENCE_COMMAND' | 'FORBIDDEN'>;

/**
 * Command as the server hands it to the Runtime: the `sender` rights instead of the actor (ADR-0008). The Runtime picks
 * the actor (`resolveCommandActor`) and the experience receives an `ExperienceCommand`.
 */
export type RuntimeCommand = Omit<ExperienceCommand, 'actor'> & { sender: CommandSender };

/**
 * The actor of a command among the roles it declares (ADR-0008): a participant when the sender plays and the command
 * allows participants, otherwise the host when the sender carries host rights and the command allows the host.
 * `undefined` means `FORBIDDEN`.
 */
export function resolveCommandActor(
  roles: readonly ExperienceActor['role'][],
  sender: CommandSender,
): ExperienceActor | undefined {
  if (sender.participantId !== null && roles.includes('participant')) {
    return { role: 'participant', participantId: sender.participantId };
  }
  if (sender.isHost && roles.includes('host')) return { role: 'host' };
  return undefined;
}

/** `ok` becomes `command.ack`; the code becomes `protocol.error` (docs/realtime-protocol.md §9). */
export type RuntimeCommandOutcome =
  { ok: true } | { ok: false; code: ExperienceRejectionCode | RuntimeRejectionCode };

/** Cap on results memorized per instance for deduplication; beyond it the oldest one is dropped. */
export const RUNTIME_DEDUP_MAX_ENTRIES = 10_000;

/**
 * Transitions of docs/domain-model.md §8 that the Runtime executes. `FINISHED` has no trigger in SDK v1.
 * `stop` in STOPPED or FINISHED is accepted without calling the experience (05 §5: repeated calls are safe).
 */
const TRANSITIONS: Record<
  Exclude<ExperienceLifecycleAction, 'dispose'>,
  { from: readonly ExperienceStatus[]; to: ExperienceStatus }
> = {
  initialize: { from: ['LOADED'], to: 'READY' },
  start: { from: ['READY'], to: 'RUNNING' },
  pause: { from: ['RUNNING'], to: 'PAUSED' },
  resume: { from: ['PAUSED'], to: 'RUNNING' },
  stop: { from: ['READY', 'RUNNING', 'PAUSED'], to: 'STOPPED' },
};

/** States in which the experience has already been initialized and still follows the room. */
const ACTIVE: readonly ExperienceStatus[] = ['READY', 'RUNNING', 'PAUSED'];

/**
 * An experience instance inside a `RoomSession`, from LOAD to DISPOSE.
 * All calls go through the instance's own queue: there are never two simultaneous calls
 * into the experience, and the order is checked when each one's turn comes.
 */
export class ExperienceRuntimeInstance {
  readonly experienceInstanceId: string;
  readonly manifest: Pick<ExperienceManifest, 'key' | 'version'>;

  #status: ExperienceStatus = 'LOADED';
  #disposed = false;
  /** The experience failed (exception or deadline): it is in STOPPED and whatever it still publishes is discarded. */
  #faulted = false;
  #queue: Promise<unknown> = Promise.resolve();
  readonly #experience: Experience<ExperienceConfiguration>;
  readonly #configuration: ExperienceConfiguration;
  readonly #capabilities: ExperienceManifest['capabilities'];
  readonly #commands: ExperienceCommandDefinitions;
  readonly #events: ExperienceEventDefinitions;
  /** Version of the instance state, incremented on each published state, public or private (ADR-0007). */
  #stateVersion = 0;
  /** Last published public state, already copied as JSON (memory only, ADR-0007). */
  #publicState: unknown = null;
  /** Last published private state of each participant; goes only in the owner's snapshot. */
  readonly #participantStates = new Map<string, unknown>();
  /** Result per actor and `commandId`, so a resend does not reach the experience again (QA-S04). */
  readonly #handled = new Map<string, RuntimeCommandOutcome>();
  readonly #ids: { roomId: string; roomSessionId: string };
  readonly #locale: Locale;
  readonly #output: ExperienceRuntimeOutput;
  readonly #now: () => Date;
  readonly #timeouts: RuntimeTimeouts;

  /** Use `loadExperience`, which resolves the definition and validates the configuration first. */
  constructor(params: {
    experience: Experience<ExperienceConfiguration>;
    manifest: ExperienceManifest;
    commands: ExperienceCommandDefinitions;
    events: ExperienceEventDefinitions;
    configuration: ExperienceConfiguration;
    roomId: string;
    roomSessionId: string;
    experienceInstanceId: string;
    locale: Locale;
    output: ExperienceRuntimeOutput;
    now: () => Date;
    timeouts: RuntimeTimeouts;
  }) {
    this.#experience = params.experience;
    this.manifest = { key: params.manifest.key, version: params.manifest.version };
    this.#capabilities = params.manifest.capabilities;
    this.#commands = params.commands;
    this.#events = params.events;
    this.#configuration = params.configuration;
    this.#ids = { roomId: params.roomId, roomSessionId: params.roomSessionId };
    this.experienceInstanceId = params.experienceInstanceId;
    this.#locale = params.locale;
    this.#output = params.output;
    this.#now = params.now;
    this.#timeouts = params.timeouts;
  }

  get status(): ExperienceStatus {
    return this.#status;
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  /**
   * Public state for the snapshot, or `null` after DISPOSE. Read synchronously, outside the queue:
   * the state is stored at the same instant it is sent, so a snapshot never lags behind an
   * update already delivered to the other connections.
   */
  snapshot(): ExperienceRuntimeSnapshot | null {
    if (this.#disposed) return null;
    return {
      key: this.manifest.key,
      status: this.#status,
      stateVersion: this.#stateVersion,
      state: this.#publicState,
      configuration: this.#configuration,
    };
  }

  /** Last private state of the participant, or `undefined` if there never was one (or after DISPOSE). */
  participantState(participantId: string): unknown {
    if (this.#disposed) return undefined;
    return this.#participantStates.get(participantId);
  }

  initialize(participants: readonly ParticipantInfo[]): Promise<void> {
    return this.#lifecycle('initialize', () =>
      this.#experience.initialize(this.#createContext(participants)),
    );
  }

  start(): Promise<void> {
    return this.#lifecycle('start', () => this.#experience.start());
  }

  /** Only for experiences that declare the `pause` capability (05 §5). */
  pause(): Promise<void> {
    return this.#lifecycle('pause', () => this.#experience.pause?.() ?? Promise.resolve());
  }

  resume(): Promise<void> {
    return this.#lifecycle('resume', () => this.#experience.resume?.() ?? Promise.resolve());
  }

  /** From READY, RUNNING or PAUSED to STOPPED; repeated, does nothing. */
  stop(): Promise<void> {
    return this.#enqueue(async () => {
      if (this.#disposed) throw new ExperienceRuntimeError('stop', 'DISPOSED');
      if (this.#status === 'STOPPED' || this.#status === 'FINISHED') return;
      if (!TRANSITIONS.stop.from.includes(this.#status)) {
        throw new ExperienceRuntimeError('stop', this.#status);
      }
      await this.#run('stop', () => this.#experience.stop());
    });
  }

  /**
   * Ends the instance from any state: stops it first if still active,
   * and does not call the experience if it was never initialized. Repeated, does nothing.
   */
  dispose(): Promise<void> {
    return this.#enqueue(async () => {
      if (this.#disposed) return;
      const initialized = this.#status !== 'LOADED';
      try {
        if (ACTIVE.includes(this.#status)) await this.#run('stop', () => this.#experience.stop());
      } finally {
        // Even if STOP fails or exceeds its deadline, the experience still receives DISPOSE to clear
        // timers; a DISPOSE that does not respond within 5 s does not hold up discarding the instance.
        try {
          if (initialized) await this.#contained('dispose', () => this.#experience.dispose());
        } finally {
          this.#disposed = true;
        }
      }
    });
  }

  /**
   * Command already authorized by the server for the room and the client type (ADR-0007).
   * In order: namespace and declared type, actor resolved from the sender rights and payload schema (Runtime
   * refusals, which do not reach the experience); then deduplication by actor and `commandId`; finally the instance state,
   * since the command reaches the experience only in RUNNING (otherwise `EXPERIENCE_NOT_READY`, 05 §5).
   * The experience receives the payload already normalized by the schema.
   */
  handleCommand(command: RuntimeCommand): Promise<RuntimeCommandOutcome> {
    return this.#enqueue(async (): Promise<RuntimeCommandOutcome> => {
      const checked = this.#checkCommand(command);
      if (!checked.ok) return checked;
      // The experience receives the resolved actor, never the sender rights.
      const accepted: ExperienceCommand = {
        type: command.type,
        commandId: command.commandId,
        actor: checked.actor,
        payload: checked.payload,
        ...(command.clientTimestamp === undefined
          ? {}
          : { clientTimestamp: command.clientTimestamp }),
      };
      const dedupKey = commandDedupKey(accepted);
      const previous = this.#handled.get(dedupKey);
      if (previous) return previous;
      if (this.#disposed || this.#status !== 'RUNNING') {
        return { ok: false, code: 'EXPERIENCE_NOT_READY' };
      }
      let outcome: RuntimeCommandOutcome;
      try {
        await withTimeout('command', this.#timeouts.commandMs, () =>
          this.#experience.handleCommand(accepted),
        );
        outcome = { ok: true };
      } catch (error) {
        if (!isExperienceError(error) || isExperienceTimeoutError(error)) {
          // An exception or deadline (2 s) is not memorized: the instance stops and the resend gets
          // EXPERIENCE_NOT_READY. The instance queue keeps going, so the room does not freeze.
          this.#fail();
          throw error;
        }
        outcome = { ok: false, code: error.code };
      }
      this.#remember(dedupKey, outcome);
      return outcome;
    });
  }

  /** Deterministic refusals of the Runtime; not memorized, since a resend gives the same result. */
  #checkCommand(
    command: RuntimeCommand,
  ):
    | { ok: true; actor: ExperienceActor; payload: unknown }
    | { ok: false; code: RuntimeRejectionCode } {
    if (
      !isInExperienceNamespace(this.manifest.key, command.type) ||
      !Object.hasOwn(this.#commands, command.type)
    ) {
      return { ok: false, code: 'INVALID_EXPERIENCE_COMMAND' };
    }
    const declaration = this.#commands[command.type];
    if (!declaration) return { ok: false, code: 'INVALID_EXPERIENCE_COMMAND' };
    const actor = resolveCommandActor(declaration.actors, command.sender);
    if (!actor) return { ok: false, code: 'FORBIDDEN' };
    const payload = declaration.payload.safeParse(command.payload);
    if (!payload.success) return { ok: false, code: 'INVALID_EXPERIENCE_COMMAND' };
    return { ok: true, actor, payload: payload.data };
  }

  #remember(key: string, outcome: RuntimeCommandOutcome): void {
    this.#handled.set(key, outcome);
    if (this.#handled.size > RUNTIME_DEDUP_MAX_ENTRIES) {
      const oldest = this.#handled.keys().next();
      if (!oldest.done) this.#handled.delete(oldest.value);
    }
  }

  participantJoined(participant: ParticipantInfo): Promise<void> {
    return this.#participantHook((experience) => experience.participantJoined?.(participant));
  }

  participantLeft(participantId: string): Promise<void> {
    return this.#participantHook((experience) => experience.participantLeft?.(participantId));
  }

  participantDisconnected(participantId: string): Promise<void> {
    return this.#participantHook((experience) =>
      experience.participantDisconnected?.(participantId),
    );
  }

  participantReconnected(participant: ParticipantInfo): Promise<void> {
    return this.#participantHook((experience) => experience.participantReconnected?.(participant));
  }

  /**
   * Presence only reaches an initialized and still active experience. Before INITIALIZE it is an invalid order
   * (the initial participants go in the context); after STOP or DISPOSE it is ignored, since
   * the room keeps receiving joins and leaves after the activity ends.
   */
  #participantHook(
    call: (experience: Experience<ExperienceConfiguration>) => Promise<void> | undefined,
  ): Promise<void> {
    return this.#enqueue(async () => {
      if (this.#disposed || !ACTIVE.includes(this.#status)) {
        if (!this.#disposed && this.#status === 'LOADED') {
          throw new ExperienceRuntimeError('participant', 'LOADED');
        }
        return;
      }
      await this.#contained('participant', () => call(this.#experience));
    });
  }

  #lifecycle(
    action: Exclude<ExperienceLifecycleAction, 'stop' | 'dispose'>,
    call: () => Promise<void>,
  ): Promise<void> {
    return this.#enqueue(async () => {
      if (this.#disposed) throw new ExperienceRuntimeError(action, 'DISPOSED');
      if (!TRANSITIONS[action].from.includes(this.#status)) {
        throw new ExperienceRuntimeError(action, this.#status);
      }
      const pauseAction = action === 'pause' || action === 'resume';
      if (pauseAction && !(this.#capabilities.includes('pause') && this.#experience[action])) {
        throw new ExperienceRuntimeError(action, this.#status);
      }
      await this.#run(action, call);
    });
  }

  /** Runs the call and applies the transition. An experience failure leads to STOPPED (docs/stack.md §8). */
  async #run(
    action: Exclude<ExperienceLifecycleAction, 'dispose'>,
    call: () => Promise<void>,
  ): Promise<void> {
    await this.#contained(action, call);
    this.#status = TRANSITIONS[action].to;
  }

  /**
   * Lifecycle call or presence notice with the 5 s deadline (ADR-0007). An exception or an exceeded
   * deadline puts the instance in STOPPED and propagates to the caller.
   */
  async #contained(
    kind: Exclude<ExperienceCallKind, 'command'>,
    call: () => Promise<void> | undefined,
  ): Promise<void> {
    try {
      await withTimeout(kind, this.#timeouts.lifecycleMs, call);
    } catch (error) {
      this.#fail();
      throw error;
    }
  }

  /** Experience failure: STOPPED, and nothing else it publishes reaches the destination. */
  #fail(): void {
    this.#status = 'STOPPED';
    this.#faulted = true;
  }

  #enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(task, task);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  /**
   * `emit` (05 §9; ADR-0007): type in the namespace and declared, payload checked by the schema and copied as JSON.
   * Refuses without publishing anything.
   */
  #publishEvent(event: ExperienceEventInput): Promise<void> {
    const type: unknown = (event as Partial<ExperienceEventInput> | null)?.type;
    if (
      typeof type !== 'string' ||
      !isInExperienceNamespace(this.manifest.key, type) ||
      !Object.hasOwn(this.#events, type)
    ) {
      return Promise.reject(
        new ExperiencePublicationError('INVALID_EXPERIENCE_EVENT', 'undeclared type'),
      );
    }
    const parsed = this.#events[type]?.payload.safeParse(event.payload);
    const payload = parsed?.success ? jsonCopy(parsed.data) : undefined;
    if (!payload) {
      return Promise.reject(
        new ExperiencePublicationError('INVALID_EXPERIENCE_EVENT', `invalid payload in ${type}`),
      );
    }
    return this.#output.emit({ type, payload: payload.value });
  }

  /** Public or private state: copied as JSON, with the instance's next version (ADR-0007). */
  #publishState(
    target: { scope: 'public' } | { scope: 'participant'; participantId: unknown },
    state: unknown,
  ): Promise<void> {
    if (
      target.scope === 'participant' &&
      (typeof target.participantId !== 'string' || !target.participantId)
    ) {
      return Promise.reject(
        new ExperiencePublicationError('UNKNOWN_PARTICIPANT', 'invalid participant'),
      );
    }
    const copy = jsonCopy(state);
    if (!copy) {
      return Promise.reject(
        new ExperiencePublicationError('INVALID_EXPERIENCE_STATE', 'state is not JSON'),
      );
    }
    this.#stateVersion += 1;
    const update = { stateVersion: this.#stateVersion, state: copy.value };
    // Stored before sending, in the same synchronous step: a snapshot built later already includes it.
    if (target.scope === 'public') {
      this.#publicState = copy.value;
      return this.#output.updateState(update);
    }
    const participantId = target.participantId as string;
    const states = this.#participantStates;
    const hadPrevious = states.has(participantId);
    const previous = states.get(participantId);
    states.set(participantId, copy.value);
    return this.#output.updateParticipantState(participantId, update).catch((error: unknown) => {
      // Refused at the destination (participant not in the room): the stored state reverts to the previous one.
      if (states.get(participantId) === copy.value) {
        if (hadPrevious) states.set(participantId, previous);
        else states.delete(participantId);
      }
      throw error;
    });
  }

  /**
   * This instance's own context, with only the docs/experience-sdk.md §7 functions. Everything the experience publishes
   * goes through the Runtime before reaching the destination (ADR-0007). After DISPOSE, anything it still publishes
   * (a forgotten timer, for example) is discarded.
   */
  #createContext(
    participants: readonly ParticipantInfo[],
  ): ExperienceContext<ExperienceConfiguration> {
    // After DISPOSE or a failure (exception or deadline), whatever still arrives is discarded: a
    // call that exceeded its deadline may finish later and publishes nothing more.
    const discarding = () => this.#disposed || this.#faulted;
    return Object.freeze({
      roomId: this.#ids.roomId,
      roomSessionId: this.#ids.roomSessionId,
      experienceInstanceId: this.experienceInstanceId,
      locale: this.#locale,
      configuration: this.#configuration,
      participants: Object.freeze(participants.map((p) => Object.freeze({ ...p }))),
      serverTime: this.#now().toISOString(),
      capabilities: Object.freeze([...this.#capabilities]),
      emit: (event: ExperienceEventInput) =>
        discarding() ? Promise.resolve() : this.#publishEvent(event),
      updateState: (state: unknown) =>
        discarding() ? Promise.resolve() : this.#publishState({ scope: 'public' }, state),
      updateParticipantState: (participantId: string, state: unknown) =>
        discarding()
          ? Promise.resolve()
          : this.#publishState({ scope: 'participant', participantId }, state),
    });
  }
}

/**
 * JSON copy of what goes to the client: cuts the reference to the experience (changing the object later does not change
 * what was published) and refuses what is not JSON (`undefined`, `BigInt`, cycles).
 */
function jsonCopy(value: unknown): { value: unknown } | undefined {
  try {
    const text = JSON.stringify(value) as string | undefined;
    return text === undefined ? undefined : { value: JSON.parse(text) as unknown };
  } catch {
    return undefined;
  }
}

/** The same `commandId` from different actors are different commands. */
function commandDedupKey(command: ExperienceCommand): string {
  return command.actor.role === 'participant'
    ? `participant:${command.actor.participantId}:${command.commandId}`
    : `host:${command.commandId}`;
}

/**
 * LOAD (05 §5): resolves the registered experience, validates the configuration and creates a new instance,
 * bound to the exact version loaded (05 §14). Nothing is called on the experience until INITIALIZE.
 */
export function loadExperience(options: LoadExperienceOptions): LoadExperienceResult {
  const definition = options.registry.get(options.key);
  if (!definition) return { ok: false, code: 'EXPERIENCE_NOT_FOUND' };
  // Room creation already refuses this; the Runtime repeats it so an instance never gets a locale it cannot serve.
  if (!definition.manifest.locales.includes(options.locale)) {
    return { ok: false, code: 'LOCALE_NOT_SUPPORTED' };
  }
  const config = validateExperienceConfig(definition, options.configuration);
  if (!config.ok) return { ok: false, code: config.code, fields: config.fields };
  const instance = new ExperienceRuntimeInstance({
    experience: definition.create(),
    manifest: definition.manifest,
    commands: definition.commands,
    events: definition.events,
    configuration: config.config,
    roomId: options.roomId,
    roomSessionId: options.roomSessionId,
    experienceInstanceId: options.experienceInstanceId,
    locale: options.locale,
    output: options.output,
    now: options.now ?? (() => new Date()),
    timeouts: {
      commandMs: options.timeouts?.commandMs ?? RUNTIME_COMMAND_TIMEOUT_MS,
      lifecycleMs: options.timeouts?.lifecycleMs ?? RUNTIME_LIFECYCLE_TIMEOUT_MS,
    },
  });
  return { ok: true, instance };
}
