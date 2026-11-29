import type { ExperienceCapability, Locale } from '@vuoo/contracts';

// Interface between the Runtime and the experience (docs/experience-sdk.md §6 to §9). Identifiers are opaque.

export interface ParticipantInfo {
  participantId: string;
  nickname: string;
}

/**
 * Filled in by the Runtime from the rights the server resolved from the connection credential, never from the
 * payload (05 §8). `host` is the room owner (ADR-0008; it was `admin`): it carries no identifier, the experience needs
 * only the role.
 */
export type ExperienceActor = { role: 'participant'; participantId: string } | { role: 'host' };

/**
 * Rights of the connection that sent a command (ADR-0008), resolved by the server from the credential: the participant
 * it plays as (`null` for a host without a seat) and whether it carries host rights. The Runtime turns it into the
 * `ExperienceActor` among the roles the command declares; the experience never sees it.
 */
export interface CommandSender {
  participantId: string | null;
  isHost: boolean;
}

export interface ExperienceCommand {
  /** Always a type declared in `commands`, in the experience namespace; the Runtime checks it. */
  type: string;
  /** Allows deduplication and idempotency. */
  commandId: string;
  actor: ExperienceActor;
  /** Already validated and normalized by the Runtime with the schema declared for the type (ADR-0007). */
  payload: unknown;
  clientTimestamp?: string;
}

export interface ExperienceEvent {
  type: string;
  eventId: string;
  payload: unknown;
  sequence?: number;
}

/** Event published by the experience; `eventId` and `sequence` are assigned by the Runtime. */
export type ExperienceEventInput = Pick<ExperienceEvent, 'type' | 'payload'>;

/** Minimal context injected in `initialize` (05 §7). No database, sockets, credentials or other rooms. */
export interface ExperienceContext<TConfig = unknown> {
  readonly roomId: string;
  readonly roomSessionId: string;
  readonly experienceInstanceId: string;
  /**
   * Locale of the room (ADR-0011, SDK 1.1), fixed at room creation and one of the manifest `locales`. The experience
   * picks content packs and any text it composes on the server by it; UI text goes through `t` on the client.
   */
  readonly locale: Locale;
  /** Already validated by the `configurationSchema` (05 §11). */
  readonly configuration: TConfig;
  readonly participants: readonly ParticipantInfo[];
  readonly serverTime: string;
  readonly capabilities: readonly ExperienceCapability[];
  emit(event: ExperienceEventInput): Promise<void>;
  /** Public state: Display, host and all Controllers. */
  updateState(state: unknown): Promise<void>;
  /** Private state: only the participant's Controllers, including the snapshot after reconnection. */
  updateParticipantState(participantId: string, state: unknown): Promise<void>;
}

/** Implementation of an experience; the Runtime calls the methods in the valid order (05 §5). */
export interface Experience<TConfig = unknown> {
  initialize(context: ExperienceContext<TConfig>): Promise<void>;
  start(): Promise<void>;
  /**
   * Receives only declared commands, from an actor with an allowed role and a valid payload (the Runtime filters).
   * Rejects with `ExperienceError` what the game rule does not accept or what arrives in a state not allowed.
   */
  handleCommand(command: ExperienceCommand): Promise<void>;
  participantJoined?(participant: ParticipantInfo): Promise<void>;
  participantLeft?(participantId: string): Promise<void>;
  participantDisconnected?(participantId: string): Promise<void>;
  participantReconnected?(participant: ParticipantInfo): Promise<void>;
  /** Required when the manifest declares the `pause` capability. */
  pause?(): Promise<void>;
  resume?(): Promise<void>;
  /** Idempotent. */
  stop(): Promise<void>;
  /** Idempotent; clears timers and intervals. */
  dispose(): Promise<void>;
}
