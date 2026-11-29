import {
  startRefusal,
  type ExperienceAction,
  type ExperienceManifest,
  type ExperienceStatus,
  type Locale,
} from '@vuoo/contracts';
import type { UserId, RoomId, RoomSessionId } from '@vuoo/domain';
import type { ParticipantInfo } from '@vuoo/experience-sdk';
import {
  isExperienceRuntimeError,
  isExperienceTimeoutError,
  type ExperienceRuntimeInstance,
} from '@vuoo/experience-sdk/runtime';
import type { ExperienceLifecycleNotice } from '@vuoo/multiplayer-core';

import type { AdminRoomSessionLookup } from './admin-realtime-credential.js';

// Session experience lifecycle driven by the Admin (ADR-0008): start, pause, resume and
// stop. Official channel: HTTP, like the room lifecycle (docs/realtime-protocol.md §7.2). The instance is created
// when the administrator starts the experience (ADR-0006) and never comes back once stopped: to
// start again, the room is restarted and the new session gets a new instance.

const NOTICE_BY_ACTION: Record<ExperienceAction, ExperienceLifecycleNotice> = {
  start: 'experience.started',
  pause: 'experience.paused',
  resume: 'experience.resumed',
  stop: 'experience.stopped',
};

export interface ExperienceControlSessions {
  load(params: {
    roomSessionId: RoomSessionId;
    roomId: RoomId;
    key: string;
    configuration: unknown;
    /** Room locale, read from the room record (ADR-0011). */
    locale: Locale;
    participants: readonly ParticipantInfo[];
  }): Promise<
    | { ok: true; instance: ExperienceRuntimeInstance }
    | {
        ok: false;
        code:
          | 'EXPERIENCE_NOT_FOUND'
          | 'INVALID_STATE_TRANSITION'
          | 'INVALID_CONFIGURATION'
          | 'LOCALE_NOT_SUPPORTED';
      }
  >;
  get(roomSessionId: RoomSessionId): ExperienceRuntimeInstance | undefined;
  /** A Display has connected at least once in the session (ADR-0008). */
  displayConnected(roomSessionId: RoomSessionId): boolean;
  announce(roomSessionId: RoomSessionId, notice: ExperienceLifecycleNotice): void;
  announceIfStopped(roomSessionId: RoomSessionId): void;
}

export type ExperienceControlResult =
  | { ok: true; experience: { key: string; status: ExperienceStatus } }
  | {
      ok: false;
      code:
        | 'ROOM_NOT_FOUND'
        | 'ROOM_NOT_OPEN'
        | 'INVALID_STATE_TRANSITION'
        | 'DISPLAY_NOT_CONNECTED'
        | 'EXPERIENCE_TIMEOUT'
        | 'EXPERIENCE_INTERNAL_ERROR';
    };

export function createExperienceControl(deps: {
  lookup: AdminRoomSessionLookup;
  sessions: ExperienceControlSessions;
  /** Manifest of a registered experience (presentation and players, ADR-0008). */
  manifestOf: (key: string) => ExperienceManifest | undefined;
  /** Participants of the session's LiveRoom in memory, if any (the gateway provides them). */
  participants: (roomSessionId: RoomSessionId) => readonly ParticipantInfo[];
  /** Experience failure in the lifecycle; goes to the server log, never to the client. */
  onError: (error: unknown, roomSessionId: RoomSessionId) => void;
}) {
  const failureCode = (error: unknown) =>
    isExperienceTimeoutError(error)
      ? ('EXPERIENCE_TIMEOUT' as const)
      : ('EXPERIENCE_INTERNAL_ERROR' as const);

  async function run(
    roomSessionId: RoomSessionId,
    instance: ExperienceRuntimeInstance,
    action: ExperienceAction,
  ): Promise<ExperienceControlResult> {
    const before = instance.status;
    try {
      await instance[action]();
    } catch (error) {
      if (isExperienceRuntimeError(error)) return { ok: false, code: 'INVALID_STATE_TRANSITION' };
      // Exception or timeout: the Runtime has already moved the instance to STOPPED.
      deps.onError(error, roomSessionId);
      deps.sessions.announceIfStopped(roomSessionId);
      return { ok: false, code: failureCode(error) };
    }
    // Stopping what is already stopped is not a change: nothing to announce.
    if (instance.status !== before) deps.sessions.announce(roomSessionId, NOTICE_BY_ACTION[action]);
    return { ok: true, experience: { key: instance.manifest.key, status: instance.status } };
  }

  return {
    /**
     * `automatic`: the start that follows a room opening (ADR-0008). Every game starts this way, without waiting for
     * its big screen: an open room is a running game. A game that needs everyone before a round gathers them in its own
     * state and starts the round with a host action.
     */
    async execute(
      administratorId: UserId,
      roomId: RoomId,
      action: ExperienceAction,
      options: { automatic?: boolean } = {},
    ): Promise<ExperienceControlResult> {
      // Another administrator's room is indistinguishable from a missing one (ADR-0003).
      const found = await deps.lookup.findRoomWithActiveSession(administratorId, roomId);
      if (!found) return { ok: false, code: 'ROOM_NOT_FOUND' };
      if (!found.activeSession) return { ok: false, code: 'ROOM_NOT_OPEN' };
      const roomSessionId = found.activeSession.id;

      let instance = deps.sessions.get(roomSessionId);
      if (!instance && action === 'start') {
        // A start by hand waits for a required Display (ADR-0008); checked before LOAD, so a refusal costs nothing.
        const manifest = deps.manifestOf(found.room.experienceKey);
        if (manifest && !options.automatic) {
          const refusal = startRefusal({
            display: manifest.presentation.display,
            displayConnected: deps.sessions.displayConnected(roomSessionId),
          });
          if (refusal) return { ok: false, code: refusal };
        }
        let loaded: Awaited<ReturnType<ExperienceControlSessions['load']>>;
        try {
          loaded = await deps.sessions.load({
            roomSessionId,
            roomId,
            key: found.room.experienceKey,
            configuration: found.room.experienceConfig,
            locale: found.room.locale,
            // Read in the same synchronous step in which the instance joins the session: nobody is left out.
            participants: deps.participants(roomSessionId),
          });
        } catch (error) {
          // INITIALIZE with an exception or timeout: the session discarded the instance.
          deps.onError(error, roomSessionId);
          return { ok: false, code: failureCode(error) };
        }
        if (!loaded.ok) {
          if (loaded.code === 'INVALID_STATE_TRANSITION') return { ok: false, code: loaded.code };
          // Experience not in the registry, or stored configuration rejected: a deployment error.
          deps.onError(new Error(`failed to load the experience: ${loaded.code}`), roomSessionId);
          return { ok: false, code: 'EXPERIENCE_INTERNAL_ERROR' };
        }
        instance = loaded.instance;
        // INITIALIZE has already completed: the instance is born ready (READY) to start.
        deps.sessions.announce(roomSessionId, 'experience.ready');
      }
      if (!instance) return { ok: false, code: 'INVALID_STATE_TRANSITION' };
      return run(roomSessionId, instance, action);
    },
  };
}

export type ExperienceControl = ReturnType<typeof createExperienceControl>;
