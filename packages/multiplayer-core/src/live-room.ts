import {
  CLOSE_CODES,
  DEFAULT_ERROR_MESSAGES,
  PROTOCOL_VERSION,
  RETRYABLE_ERROR_CODES,
  type ClientMessage,
  type ClientType,
  type ErrorCode,
  type ExperienceStatus,
  type ParticipantPresence,
  type ParticipantSummary,
  type RoomMessageType,
  type ServerMessageOf,
  type ServerMessageType,
} from '@vuoo/contracts';
import type { UserId, ParticipantId, RoomSessionId } from '@vuoo/domain';

import type {
  CommandSender,
  ConnectionIdentity,
  ExperienceCommandPort,
  ExperienceParticipant,
  ExperiencePresencePort,
  ExperienceSnapshotSource,
  Outbox,
  PresenceChange,
  PresenceRecorder,
  RoomContext,
  Scheduler,
} from './ports.js';
import { snapshotFor } from './snapshot.js';

export interface LiveRoomOptions {
  roomSessionId: RoomSessionId;
  /** Context read by the server when authenticating the first connection; never comes from the client. */
  room: RoomContext;
  outbox: Outbox;
  scheduler: Scheduler;
  generateId: () => string;
  /** Window in which a disconnected participant can come back with the same identity (ADR-0002: 60 s). */
  resumeWindowMs: number;
  /** Retention of `messageId` for deduplication (ADR-0002: 60 s). */
  dedupWindowMs: number;
  /** Cap on remembered responses per room, a memory defence; above it the oldest one is dropped. */
  dedupMaxEntries?: number;
  /** Experience commands; without the port, `EXPERIENCE_NOT_READY`. */
  commands?: ExperienceCommandPort;
  /** Called with unexpected failures; the room keeps working. */
  onError?: (error: unknown) => void;
  /** Records connection, drop, exit and expiry in the database, without blocking the room. */
  presence?: PresenceRecorder;
  /** Experience state for the snapshot; without it, `experience: null`. */
  experience?: ExperienceSnapshotSource;
  /** Join, drop, return and exit notices to the session experience. */
  experiencePresence?: ExperiencePresencePort;
  /** Room with no connections and no participant in the resume window: the server may discard it. */
  onIdle?: () => void;
}

export type AttachResult = { ok: true } | { ok: false; code: ErrorCode };

/** Experience event to publish: type and payload already verified by the Runtime. */
export interface ExperienceEventPublication {
  type: string;
  payload: unknown;
}

/** Experience state to publish, with the version assigned by the Runtime. */
export interface ExperienceStatePublication {
  stateVersion: number;
  state: unknown;
}
/** Experience lifecycle notices (docs/realtime-protocol.md §8.4), all with `{ key, status }`. */
export type ExperienceLifecycleNotice = Extract<
  RoomMessageType,
  | 'experience.loaded'
  | 'experience.ready'
  | 'experience.started'
  | 'experience.paused'
  | 'experience.resumed'
  | 'experience.finished'
  | 'experience.stopped'
>;
export type CloseReason = ServerMessageOf<'room.closed'>['payload']['reason'];

interface ConnectionState {
  connectionId: string;
  clientType: ClientType;
  participantId: ParticipantId | undefined;
  hostUserId: UserId | undefined;
  /** HOST, or a CONTROLLER whose credential carries host rights (ADR-0008). */
  isHost: boolean;
}

interface ParticipantState {
  participantId: ParticipantId;
  nickname: string;
  presence: ParticipantPresence;
  connectionId: string | undefined;
  cancelExpiry: (() => void) | undefined;
}

/** Commands with effect: they receive an ACK or an error and are deduplicated (docs/realtime-protocol.md §9 and §11). */
const COMMANDS_WITH_EFFECT = new Set<ClientMessage['type']>([
  'controller.command',
  'host.command',
  'controller.leave',
]);
const AUDIENCE_ROOM_VIEW: ReadonlySet<ClientType> = new Set(['DISPLAY', 'HOST']);
export const DEFAULT_DEDUP_MAX_ENTRIES = 20_000;
const HOST_DEDUP_PREFIX = 'host:';
const noop = () => {};

/**
 * Live state of a RoomSession: presence, sequence, snapshot and serial commands (docs/stack.md §7).
 * Every state change (attach, detach, command, expiry, closing) goes through the same queue,
 * so an asynchronous command never interleaves with another change in the room.
 * It knows nothing about `ws`, Fastify or the database (invariant 7).
 */
export class LiveRoom {
  readonly roomSessionId: RoomSessionId;
  readonly context: RoomContext;
  private readonly options: LiveRoomOptions;
  private readonly connections = new Map<string, ConnectionState>();
  private readonly participants = new Map<ParticipantId, ParticipantState>();
  /**
   * Participants who left or whose window expired (ADR-0012). Only identifiers are kept, never nicknames: they refuse a
   * late return while the deletion is still being recorded, and they keep out of snapshots and notices.
   */
  private readonly removed = new Set<ParticipantId>();
  private readonly processed = new Map<string, { expiresAt: number; response: string }>();
  private sequence = 0;
  private queue: Promise<void> = Promise.resolve();
  /** Attaches in the queue: the room cannot be discarded as idle while there is any. */
  private pendingAttaches = 0;
  /**
   * Until when there is a remembered response from a Host. Without connections, only it keeps the room alive: the Host
   * reconnects with another credential and the resend must find the response.
   */
  private hostDedupUntil = 0;
  private cancelIdleCheck: (() => void) | undefined;
  private closed = false;

  constructor(options: LiveRoomOptions) {
    this.options = options;
    this.roomSessionId = options.roomSessionId;
    this.context = options.room;
  }

  get connectionCount(): number {
    return this.connections.size;
  }

  get isClosed(): boolean {
    return this.closed;
  }

  /**
   * No connection, no participant that can still come back (CONNECTED or DISCONNECTED), and
   * no Host response still within the deduplication window.
   */
  get isIdle(): boolean {
    return !this.hasPresence() && this.options.scheduler.now() >= this.hostDedupUntil;
  }

  private hasPresence(): boolean {
    if (this.connections.size > 0 || this.pendingAttaches > 0) return true;
    for (const participant of this.participants.values()) {
      if (participant.presence === 'CONNECTED' || participant.presence === 'DISCONNECTED')
        return true;
    }
    return false;
  }

  /** Waits for everything already in the room queue. */
  settled(): Promise<void> {
    return this.queue;
  }

  /**
   * Binds an authenticated connection to the room; sends `connection.accepted` and `room.snapshot`.
   * Commands from the same connection queued afterwards only run after the snapshot.
   */
  attach(connectionId: string, identity: ConnectionIdentity): Promise<AttachResult> {
    this.pendingAttaches += 1;
    return this.enqueue((): AttachResult => {
      try {
        return this.attachNow(connectionId, identity);
      } catch (error) {
        this.options.onError?.(error);
        return { ok: false, code: 'INTERNAL_ERROR' };
      } finally {
        this.pendingAttaches -= 1;
      }
    });
  }

  private attachNow(connectionId: string, identity: ConnectionIdentity): AttachResult {
    if (this.closed) return { ok: false, code: 'ROOM_NOT_OPEN' };
    if (identity.roomSessionId !== this.roomSessionId) return { ok: false, code: 'FORBIDDEN' };

    const participantInfo = identity.clientType === 'CONTROLLER' ? identity.participant : undefined;
    if (identity.clientType === 'CONTROLLER' && !participantInfo)
      return { ok: false, code: 'UNAUTHENTICATED' };
    if (identity.clientType === 'HOST' && !identity.hostUserId)
      return { ok: false, code: 'UNAUTHENTICATED' };

    let resumed = false;
    let event: 'room.participant.joined' | 'room.participant.reconnected' | undefined;
    let participant: ParticipantState | undefined;

    if (participantInfo) {
      if (this.removed.has(participantInfo.participantId)) {
        return { ok: false, code: 'SESSION_EXPIRED' };
      }
      participant = this.participants.get(participantInfo.participantId);
      if (participant) {
        resumed = true;
        if (participant.connectionId) {
          // One active connection per credential: the new one replaces the previous one (ADR-0006).
          const previous = participant.connectionId;
          this.connections.delete(previous);
          this.options.outbox.close(previous, CLOSE_CODES.REPLACED, 'replaced');
        } else {
          participant.cancelExpiry?.();
          participant.cancelExpiry = undefined;
          event = 'room.participant.reconnected';
        }
        participant.presence = 'CONNECTED';
        participant.connectionId = connectionId;
      } else {
        participant = {
          participantId: participantInfo.participantId,
          nickname: participantInfo.nickname,
          presence: 'CONNECTED',
          connectionId,
          cancelExpiry: undefined,
        };
        this.participants.set(participant.participantId, participant);
        // Unknown to this LiveRoom, but already connected before (recreated LiveRoom): it is a return, with
        // the same participant, not a new entry.
        resumed = participantInfo.returning === true;
        event = resumed ? 'room.participant.reconnected' : 'room.participant.joined';
      }
    }

    this.connections.set(connectionId, {
      connectionId,
      clientType: identity.clientType,
      participantId: participant?.participantId,
      hostUserId: identity.clientType === 'HOST' ? identity.hostUserId : undefined,
      isHost: identity.clientType === 'HOST' || participantInfo?.isHost === true,
    });

    this.sendTo(
      connectionId,
      this.connectionMessage('connection.accepted', {
        clientType: identity.clientType,
        resumed,
        ...(participant
          ? {
              participant: {
                participantId: participant.participantId,
                nickname: participant.nickname,
              },
            }
          : {}),
      }),
    );
    this.sendSnapshot(connectionId);
    if (identity.clientType === 'DISPLAY') {
      this.notifyExperience((port) => {
        port.displayAttached();
      });
    }
    if (participant && event)
      this.broadcastRoomView(event, { participant: summarize(participant) });
    // First connection and return within the grace window: JOINING or DISCONNECTED becomes CONNECTED.
    if (participant && event) this.recordPresence(participant.participantId, 'connect');
    if (participant && event) {
      const info = { participantId: participant.participantId, nickname: participant.nickname };
      this.notifyExperience((port) => {
        if (event === 'room.participant.joined') port.joined(info);
        else port.reconnected(info);
      });
    }
    return { ok: true };
  }

  /**
   * Closes every Display connection: a newly paired screen replaces the earlier ones (ADR-0008), which must stop
   * receiving the room view (it carries nicknames). The new Display connects after this is queued.
   */
  closeDisplays(): Promise<void> {
    return this.enqueueSafely(() => {
      for (const [connectionId, connection] of this.connections) {
        if (connection.clientType !== 'DISPLAY') continue;
        this.connections.delete(connectionId);
        this.options.outbox.close(connectionId, CLOSE_CODES.REPLACED, 'replaced');
      }
    });
  }

  /** Connection lost at the transport. The participant becomes DISCONNECTED and expires after the window (docs/domain-model.md §7). */
  detach(connectionId: string): Promise<void> {
    return this.enqueueSafely(() => {
      const connection = this.connections.get(connectionId);
      if (!connection) return;
      this.connections.delete(connectionId);
      this.markDisconnected(connection, connectionId);
      this.notifyIfIdle();
    });
  }

  private markDisconnected(connection: ConnectionState, connectionId: string): void {
    const participant = connection.participantId
      ? this.participants.get(connection.participantId)
      : undefined;
    if (
      !participant ||
      participant.connectionId !== connectionId ||
      participant.presence !== 'CONNECTED'
    )
      return;

    participant.presence = 'DISCONNECTED';
    participant.connectionId = undefined;
    this.broadcastRoomView('room.participant.disconnected', {
      participant: summarize(participant),
    });
    this.recordPresence(participant.participantId, 'disconnect');
    this.notifyExperience((port) => {
      port.disconnected(participant.participantId);
    });
    const cancel = this.options.scheduler.schedule(this.options.resumeWindowMs, () => {
      void this.enqueueSafely(() => {
        // A reconnection that entered the queue before the expiry has already cancelled this deadline.
        if (participant.cancelExpiry !== cancel) return;
        participant.cancelExpiry = undefined;
        if (participant.presence !== 'DISCONNECTED' || this.closed) return;
        participant.presence = 'EXPIRED';
        this.broadcastRoomView('room.participant.expired', { participant: summarize(participant) });
        this.forget(participant);
        // Deletes the participant and its credential: frees the seat and refuses the return in a recreated LiveRoom.
        this.recordPresence(participant.participantId, 'expire');
        this.notifyExperience((port) => {
          port.left(participant.participantId);
        });
        this.notifyIfIdle();
      });
    });
    participant.cancelExpiry = cancel;
  }

  private notifyIfIdle(): void {
    if (this.closed || this.hasPresence()) return;
    const remaining = this.hostDedupUntil - this.options.scheduler.now();
    if (remaining <= 0) {
      this.options.onIdle?.();
      return;
    }
    // Only Host responses keep the room alive: re-evaluates when the last one expires.
    this.cancelIdleCheck?.();
    this.cancelIdleCheck = this.options.scheduler.schedule(remaining, () => {
      void this.enqueueSafely(() => {
        this.cancelIdleCheck = undefined;
        this.notifyIfIdle();
      });
    });
  }

  /** Processes a command already validated at the edge. Commands of a room run serially (docs/stack.md §7). */
  handle(connectionId: string, message: ClientMessage): Promise<void> {
    return this.enqueue(async () => {
      try {
        await this.process(connectionId, message);
      } catch (error) {
        // INTERNAL_ERROR is not remembered: resending the same messageId is processed again.
        this.options.onError?.(error);
        this.sendError(connectionId, message.messageId, 'INTERNAL_ERROR');
      }
    });
  }

  /** Ends the session: notifies everyone and closes the connections, after what is already queued. */
  close(reason: CloseReason): Promise<void> {
    return this.enqueueSafely(() => {
      if (this.closed) return;
      this.closed = true;
      this.broadcast('room.closed', { reason }, () => true);
      for (const participant of this.participants.values()) {
        participant.cancelExpiry?.();
        // On shutdown the session goes on: whoever was connected becomes DISCONNECTED in the database and,
        // if it does not return within the window, it is treated as expired after the restart.
        if (reason === 'shutdown' && participant.presence === 'CONNECTED')
          this.recordPresence(participant.participantId, 'disconnect');
      }
      this.cancelIdleCheck?.();
      const code = reason === 'shutdown' ? CLOSE_CODES.SERVER_SHUTDOWN : CLOSE_CODES.ROOM_CLOSED;
      for (const connectionId of this.connections.keys())
        this.options.outbox.close(connectionId, code, reason);
      this.connections.clear();
    });
  }

  /*
   * Experience publication (ADR-0007), already verified by the Runtime. It does not go through the room queue:
   * the experience publishes during a command, which already occupies the queue, and waiting for it would lock the room.
   * Sending is synchronous, so it does not interleave with another change. After closing, nothing goes out.
   */

  /** `experience.event` to all connections of the room; the `eventId` is assigned here. */
  publishExperienceEvent(key: string, event: ExperienceEventPublication): void {
    if (this.closed) return;
    this.broadcast(
      'experience.event',
      {
        key,
        event: { type: event.type, eventId: this.options.generateId(), payload: event.payload },
      },
      () => true,
    );
  }

  /** Public state: `experience.state.updated` to Display, Host and all Controllers (05 §7). */
  publishExperienceState(key: string, update: ExperienceStatePublication): void {
    if (this.closed) return;
    this.broadcast(
      'experience.state.updated',
      { key, stateVersion: update.stateVersion, state: update.state },
      () => true,
    );
  }

  /**
   * Private state: `experience.participant_state.updated` only to the connection of the participant itself.
   * Returns `false` for a participant that is not from this room, and nothing is sent (invariant 2).
   */
  publishParticipantState(
    key: string,
    participantId: string,
    update: ExperienceStatePublication,
  ): boolean {
    if (!this.participants.has(participantId as ParticipantId)) return false;
    if (this.closed) return true;
    this.broadcast(
      'experience.participant_state.updated',
      { key, stateVersion: update.stateVersion, state: update.state },
      (connection) =>
        connection.clientType === 'CONTROLLER' && connection.participantId === participantId,
    );
    return true;
  }

  /**
   * Lifecycle notice of the experience (`experience.ready`, `experience.started`...) to all
   * connections of the room (ADR-0008). The server changes the lifecycle, not the experience; the
   * sending is synchronous and, after closing, nothing goes out.
   */
  publishExperienceLifecycle(
    type: ExperienceLifecycleNotice,
    key: string,
    status: ExperienceStatus,
  ): void {
    if (this.closed) return;
    this.broadcast(type, { key, status }, () => true);
  }

  /**
   * Participants that can still play (connected or in the resume window), for the INITIALIZE
   * of an experience started while the room is already in use. Read synchronously.
   */
  experienceParticipants(): ExperienceParticipant[] {
    return [...this.participants.values()]
      .filter(
        (participant) =>
          participant.presence === 'CONNECTED' || participant.presence === 'DISCONNECTED',
      )
      .map(({ participantId, nickname }) => ({ participantId, nickname }));
  }

  /** Runs `task` after everything already in the queue; the queue is never left rejected. */
  private enqueue<T>(task: () => T | Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.then(noop, noop);
    return result;
  }

  /** Internal room change: a failure goes to `onError` and does not reach the caller. */
  private enqueueSafely(task: () => void): Promise<void> {
    return this.enqueue(() => {
      try {
        task();
      } catch (error) {
        this.options.onError?.(error);
      }
    });
  }

  /**
   * Deduplication key stable across reconnections (ADR-0002): participant for the Controller and
   * owner for the Host. The Display has no command with effect; it keeps the connection.
   */
  private dedupKeyOf(connection: ConnectionState, messageId: string): string {
    if (connection.participantId) return `participant:${connection.participantId}:${messageId}`;
    if (connection.hostUserId) return `${HOST_DEDUP_PREFIX}${connection.hostUserId}:${messageId}`;
    return `connection:${connection.connectionId}:${messageId}`;
  }

  private async process(connectionId: string, message: ClientMessage): Promise<void> {
    const connection = this.connections.get(connectionId);
    if (!connection) return;

    const dedupKey = COMMANDS_WITH_EFFECT.has(message.type)
      ? this.dedupKeyOf(connection, message.messageId)
      : undefined;
    if (dedupKey) {
      const previous = this.recall(dedupKey);
      if (previous) {
        this.options.outbox.send(connectionId, previous);
        return;
      }
    }

    const reply = (data: string) => {
      if (dedupKey) this.remember(dedupKey, data);
      this.options.outbox.send(connectionId, data);
    };
    const fail = (code: ErrorCode) => {
      reply(this.errorMessage(message.messageId, code));
    };

    switch (message.type) {
      case 'connection.authenticate':
        // Already authenticated: the connection does not change identity or room.
        fail('INVALID_MESSAGE');
        return;
      case 'room.snapshot.request':
        this.sendSnapshot(connectionId);
        return;
      case 'controller.command':
      case 'host.command': {
        const sender = senderOf(connection, message.type);
        if (!sender) {
          fail('FORBIDDEN');
          return;
        }
        const commands = this.options.commands;
        if (!commands) {
          fail('EXPERIENCE_NOT_READY');
          return;
        }
        const outcome = await commands.execute({
          commandId: message.messageId,
          sender,
          command: message.payload.command,
          data: message.payload.data,
        });
        if (outcome.ok) {
          reply(
            this.connectionMessage('command.ack', {
              correlationId: message.messageId,
              status: 'accepted',
            }),
          );
        } else {
          fail(outcome.code);
        }
        return;
      }
      case 'controller.leave': {
        if (connection.clientType !== 'CONTROLLER' || !connection.participantId) {
          fail('FORBIDDEN');
          return;
        }
        const participant = this.participants.get(connection.participantId);
        reply(
          this.connectionMessage('command.ack', {
            correlationId: message.messageId,
            status: 'accepted',
          }),
        );
        if (participant) {
          participant.presence = 'LEFT';
          participant.connectionId = undefined;
          this.connections.delete(connectionId);
          this.options.outbox.close(connectionId, CLOSE_CODES.LEFT, 'left');
          this.broadcastRoomView('room.participant.left', { participant: summarize(participant) });
          this.forget(participant);
          this.recordPresence(participant.participantId, 'leave');
          this.notifyExperience((port) => {
            port.left(participant.participantId);
          });
          this.notifyIfIdle();
        }
        return;
      }
    }
  }

  private sendSnapshot(connectionId: string): void {
    const connection = this.connections.get(connectionId);
    if (!connection) return;
    const payload = snapshotFor(
      connection.clientType,
      {
        roomSessionId: this.roomSessionId,
        room: this.context,
        participants: [...this.participants.values()].map(summarize),
        experience: this.options.experience,
      },
      connection.participantId,
      connection.isHost,
    );
    // The snapshot carries the current sequence without incrementing it: following events will have a higher sequence (docs/realtime-protocol.md §10).
    this.sendTo(connectionId, this.roomMessage('room.snapshot', payload, this.sequence));
  }

  /** Drops the participant from the room state once the leave or expiry was announced (ADR-0012). */
  private forget(participant: ParticipantState): void {
    this.participants.delete(participant.participantId);
    this.removed.add(participant.participantId);
  }

  /** Recording never brings the room down: a synchronous failure of the port goes to `onError`. */
  private recordPresence(participantId: ParticipantId, action: PresenceChange['action']): void {
    try {
      this.options.presence?.record({
        roomSessionId: this.roomSessionId,
        participantId,
        action,
        at: new Date(this.options.scheduler.now()),
      });
    } catch (error) {
      this.options.onError?.(error);
    }
  }

  /** Presence notice to the experience; it never brings the room down, and nothing goes out after closing. */
  private notifyExperience(call: (port: ExperiencePresencePort) => void): void {
    const port = this.options.experiencePresence;
    if (!port || this.closed) return;
    try {
      call(port);
    } catch (error) {
      this.options.onError?.(error);
    }
  }

  /** Presence events go to Display and Host; Controllers do not receive data about other participants (ADR-0009). */
  private broadcastRoomView<T extends RoomMessageType>(
    type: T,
    payload: ServerMessageOf<T>['payload'],
  ): void {
    this.broadcast(type, payload, (connection) => AUDIENCE_ROOM_VIEW.has(connection.clientType));
  }

  private broadcast<T extends RoomMessageType>(
    type: T,
    payload: ServerMessageOf<T>['payload'],
    audience: (connection: ConnectionState) => boolean,
  ): void {
    this.sequence += 1;
    const data = this.roomMessage(type, payload, this.sequence);
    for (const connection of this.connections.values()) {
      if (audience(connection)) this.options.outbox.send(connection.connectionId, data);
    }
  }

  private sendTo(connectionId: string, data: string): void {
    this.options.outbox.send(connectionId, data);
  }

  private sendError(connectionId: string, correlationId: string | null, code: ErrorCode): void {
    this.sendTo(connectionId, this.errorMessage(correlationId, code));
  }

  private errorMessage(correlationId: string | null, code: ErrorCode): string {
    return this.connectionMessage('protocol.error', {
      correlationId,
      code,
      message: DEFAULT_ERROR_MESSAGES[code],
      retryable: RETRYABLE_ERROR_CODES.has(code),
    });
  }

  private connectionMessage<T extends ServerMessageType>(
    type: T,
    payload: ServerMessageOf<T>['payload'],
  ): string {
    return JSON.stringify({
      protocolVersion: PROTOCOL_VERSION,
      messageId: this.options.generateId(),
      type,
      serverTime: new Date(this.options.scheduler.now()).toISOString(),
      payload,
    });
  }

  private roomMessage<T extends RoomMessageType>(
    type: T,
    payload: ServerMessageOf<T>['payload'],
    sequence: number,
  ): string {
    return JSON.stringify({
      protocolVersion: PROTOCOL_VERSION,
      messageId: this.options.generateId(),
      type,
      serverTime: new Date(this.options.scheduler.now()).toISOString(),
      roomSessionId: this.roomSessionId,
      sequence,
      payload,
    });
  }

  private recall(key: string): string | undefined {
    const now = this.options.scheduler.now();
    for (const [storedKey, entry] of this.processed) {
      if (entry.expiresAt > now) break; // Inserted in time order: the rest is still valid.
      this.processed.delete(storedKey);
    }
    return this.processed.get(key)?.response;
  }

  private remember(key: string, response: string): void {
    const expiresAt = this.options.scheduler.now() + this.options.dedupWindowMs;
    this.processed.set(key, { expiresAt, response });
    if (key.startsWith(HOST_DEDUP_PREFIX)) this.hostDedupUntil = expiresAt;
    const max = this.options.dedupMaxEntries ?? DEFAULT_DEDUP_MAX_ENTRIES;
    // Inserted in time order: the first key is the oldest.
    while (this.processed.size > max) {
      const oldest = this.processed.keys().next();
      if (oldest.done) break;
      this.processed.delete(oldest.value);
    }
  }
}

/**
 * The sender comes from the connection client type and credential (ADR-0008): `controller.command` from a Controller,
 * with the host rights of its credential, and `host.command` from a Host without a seat. A command from another
 * client type has no sender and is refused with `FORBIDDEN`.
 */
function senderOf(
  connection: ConnectionState,
  type: 'controller.command' | 'host.command',
): CommandSender | undefined {
  if (type === 'controller.command' && connection.clientType === 'CONTROLLER') {
    return connection.participantId
      ? { participantId: connection.participantId, isHost: connection.isHost }
      : undefined;
  }
  if (type === 'host.command' && connection.clientType === 'HOST') {
    return connection.hostUserId ? { participantId: null, isHost: true } : undefined;
  }
  return undefined;
}

function summarize(participant: ParticipantState): ParticipantSummary {
  return {
    participantId: participant.participantId,
    nickname: participant.nickname,
    presence: participant.presence,
  };
}
