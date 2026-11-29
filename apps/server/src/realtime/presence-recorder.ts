import {
  PARTICIPANT_STATUSES,
  transitionParticipant,
  type ParticipantId,
  type ParticipantStatus,
  type ParticipantTransitionAction,
  type RoomSessionId,
} from '@vuoo/domain';
import type { PresenceRecorder } from '@vuoo/multiplayer-core';

import type { GatewayLogger } from './gateway.js';

export interface PresenceTransition {
  roomSessionId: RoomSessionId;
  participantId: ParticipantId;
  /** Accepted source states; outside them nothing changes (e.g. already CONNECTED in a recreated LiveRoom). */
  from: readonly ParticipantStatus[];
  to: ParticipantStatus;
  /** Moment of the change; recorded as `last_seen_at` (docs/realtime-protocol.md §13: never on every heartbeat). */
  at: Date;
}

/** Deletion of a participant who left or whose window expired (ADR-0012). */
export interface PresenceRemoval {
  roomSessionId: RoomSessionId;
  participantId: ParticipantId;
}

export interface ParticipantPresenceStore {
  /** Applies the transition conditionally. */
  transition(change: PresenceTransition): Promise<boolean>;
  /** Deletes the participant and, with it, its credentials; `false` when it was already gone (ADR-0012). */
  remove(change: PresenceRemoval): Promise<boolean>;
}

/** Source states and target of each action, taken from the domain state machine (docs/domain-model.md §7). */
function ruleFor(action: ParticipantTransitionAction) {
  const from = PARTICIPANT_STATUSES.filter((status) => transitionParticipant(status, action).ok);
  const targets = new Set(
    from.map((status) => {
      const result = transitionParticipant(status, action);
      return result.ok ? result.to : status;
    }),
  );
  const [to] = targets;
  if (!to || targets.size !== 1)
    throw new Error(`presence action without a single target: ${action}`);
  return { from, to };
}

const RULES = {
  connect: ruleFor('connect'),
  disconnect: ruleFor('disconnect'),
} as const;

/**
 * Records the presence in the database off the critical path: the LiveRoom does not
 * wait, a failure only goes to the log, and a participant's changes are applied in order, so that
 * a drop never reaches the database before the connection, nor an expiry before the drop. An exit or an expiry
 * deletes the participant (ADR-0012); the LiveRoom already validated it in memory, so the deletion is accepted
 * whatever the stored state is (the database may have fallen behind).
 */
export function createPresenceRecorder(deps: {
  store: ParticipantPresenceStore;
  logger: Pick<GatewayLogger, 'error' | 'warn'>;
}): PresenceRecorder & {
  settled(): Promise<void>;
  pendingFor(roomSessionId: RoomSessionId): Promise<void> | undefined;
} {
  const pending = new Map<ParticipantId, Promise<void>>();
  const bySession = new Map<RoomSessionId, Set<Promise<void>>>();

  return {
    record(change) {
      const { roomSessionId, participantId, action, at } = change;
      const previous = pending.get(participantId) ?? Promise.resolve();
      const current = previous
        .then(() =>
          action === 'leave' || action === 'expire'
            ? deps.store.remove({ roomSessionId, participantId })
            : deps.store.transition({ roomSessionId, participantId, at, ...RULES[action] }),
        )
        .then(
          (applied) => {
            // A repeated connection (recreated LiveRoom) is expected; a deletion that removes nothing is not.
            if (!applied && (action === 'leave' || action === 'expire')) {
              deps.logger.warn(
                { roomSessionId, participantId, action },
                'participant deletion not recorded: outside the session or already deleted',
              );
            }
          },
          (error: unknown) => {
            deps.logger.error(
              { err: error, roomSessionId, participantId, action },
              'presence recording failure',
            );
          },
        );
      pending.set(participantId, current);
      const ofSession = bySession.get(roomSessionId) ?? new Set();
      ofSession.add(current);
      bySession.set(roomSessionId, ofSession);
      void current.then(() => {
        if (pending.get(participantId) === current) pending.delete(participantId);
        ofSession.delete(current);
        if (ofSession.size === 0 && bySession.get(roomSessionId) === ofSession)
          bySession.delete(roomSessionId);
      });
    },
    /** Recordings in progress for the session; `undefined` when there are none. */
    pendingFor(roomSessionId) {
      const ofSession = bySession.get(roomSessionId);
      return ofSession && ofSession.size > 0
        ? Promise.all(ofSession).then(() => undefined)
        : undefined;
    },
    /** Waits for the recordings in progress (tests and process shutdown). */
    async settled() {
      await Promise.all(pending.values());
    },
  };
}
