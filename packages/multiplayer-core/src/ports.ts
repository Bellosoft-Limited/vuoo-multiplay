import type { ClientType, ErrorCode, ExperienceSnapshot, Locale } from '@vuoo/contracts';
import type {
  UserId,
  ParticipantAction,
  ParticipantId,
  RoomId,
  RoomSessionId,
  RoomStatus,
} from '@vuoo/domain';

/**
 * Output of the LiveRoom to the transport. The gateway implements it with `ws`; the tests use an in-memory recorder.
 * `data` is already the serialized envelope: a broadcast serializes once and sends the same text to everyone (docs/stack.md §7).
 */
export interface Outbox {
  send(connectionId: string, data: string): void;
  close(connectionId: string, code: number, reason: string): void;
}

/** Scheduling injected to keep the core free of environment APIs and testable without real waiting. */
export interface Scheduler {
  /** Schedules `fn` and returns the function that cancels it. */
  schedule(delayMs: number, fn: () => void): () => void;
  now(): number;
}

/** Room and session data read by the server at authentication time, never sent by the client. */
export interface RoomContext {
  roomId: RoomId;
  name: string;
  status: RoomStatus;
  publicCode: string;
  /** Room locale (ADR-0011): stored with the room, sent in every snapshot, never taken from a client. */
  locale: Locale;
  maxParticipants: number;
  sessionSequenceNumber: number;
}

/** Who the connection is, resolved by the server from the credential — never by the client (invariant 2). */
export interface ConnectionIdentity {
  clientType: ClientType;
  roomSessionId: RoomSessionId;
  room: RoomContext;
  /**
   * Present only for CONTROLLER. `returning` indicates that the server has already seen the participant
   * connected in this session (CONNECTED or DISCONNECTED in the database): a recreated LiveRoom (server
   * restarted) treats the connection as a return, not as a new entry. `isHost` is true when the
   * credential was issued at join to the room owner (ADR-0008): the connection also carries host rights.
   */
  participant?: {
    participantId: ParticipantId;
    nickname: string;
    returning?: boolean;
    isHost?: boolean;
  };
  /** Present only for HOST: the owner of the room who requested the credential (ADR-0004, ADR-0008). */
  hostUserId?: UserId;
}

/** Public state of the experience, in the snapshot format (docs/realtime-protocol.md §10). */
export type ExperiencePublicSnapshot = Omit<ExperienceSnapshot, 'privateState'>;

/**
 * Experience port for the snapshot connects the Runtime here. Without it, `experience` is `null`.
 * The core calls `getPrivate` only to build the snapshot of the Controller that owns the state.
 */
export interface ExperienceSnapshotSource {
  getPublic(): ExperiencePublicSnapshot | null;
  getPrivate(participantId: ParticipantId): unknown;
}

/** Participant as the experience sees it (docs/experience-sdk.md §7): only the opaque identifier and the nickname. */
export interface ExperienceParticipant {
  participantId: ParticipantId;
  nickname: string;
}

/**
 * Room presence notified to the experience of the session (docs/experience-sdk.md §6). The LiveRoom calls it
 * synchronously, right after applying the change, and does not wait for the result: the implementation handles
 * its own failures. The expiry of the resume deadline arrives as a departure (`left`).
 */
export interface ExperiencePresencePort {
  joined(participant: ExperienceParticipant): void;
  reconnected(participant: ExperienceParticipant): void;
  disconnected(participantId: ParticipantId): void;
  left(participantId: ParticipantId): void;
  /**
   * A Display connected to the room (ADR-0008): with `presentation.display` `required`, the host can only start the
   * experience after this happened once in the session. Called on every Display attach.
   */
  displayAttached(): void;
}

/**
 * Presence change that the server records in the database (docs/domain-model.md §7): connection (first or return),
 * drop, explicit exit and expiry of the grace window. `at` becomes the last
 * presence seen for the participant.
 */
export interface PresenceChange {
  roomSessionId: RoomSessionId;
  participantId: ParticipantId;
  action: ParticipantAction;
  at: Date;
}

/**
 * Presence recording outside the critical path: the LiveRoom neither waits for nor depends on the result,
 * and the implementation handles its own failures (docs/realtime-protocol.md §13).
 */
export interface PresenceRecorder {
  record(change: PresenceChange): void;
}

/**
 * Rights of the connection that sent the command, defined by the server from the credential, never from the payload
 * (docs/experience-sdk.md §8; ADR-0008): the participant it plays as (`null` for a Host without a seat) and whether it carries host
 * rights. The Runtime picks the actor among the roles the command declares.
 */
export interface CommandSender {
  participantId: ParticipantId | null;
  isHost: boolean;
}

/** Experience command already authorized by the client type, on its way to the Runtime. */
export interface ExperienceCommandRequest {
  commandId: string;
  sender: CommandSender;
  command: string;
  data: unknown;
}

/** `ok` becomes `command.ack`; a code becomes `protocol.error`. An exception becomes `INTERNAL_ERROR`. */
export type ExperienceCommandOutcome = { ok: true } | { ok: false; code: ErrorCode };

/**
 * Asynchronous port for experience commands; the server connects the Runtime here. The Runtime
 * limits each command to 2 s and answers `EXPERIENCE_TIMEOUT` when it overruns (ADR-0007), so the
 * LiveRoom, which waits for each call before the next command of the room, does not get stuck.
 * Without it, experience commands receive `EXPERIENCE_NOT_READY`.
 */
export interface ExperienceCommandPort {
  execute(request: ExperienceCommandRequest): Promise<ExperienceCommandOutcome>;
}
