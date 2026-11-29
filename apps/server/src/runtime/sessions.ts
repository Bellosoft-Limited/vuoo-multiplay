import type { Locale } from '@vuoo/contracts';
import type { RoomId, RoomSessionId } from '@vuoo/domain';
import type { ExperienceRegistry, ParticipantInfo } from '@vuoo/experience-sdk';
import {
  loadExperience,
  type ExperienceRuntimeInstance,
  type RuntimeTimeouts,
} from '@vuoo/experience-sdk/runtime';
import type { ExperienceLifecycleNotice, LiveRoom, LiveRoomOptions } from '@vuoo/multiplayer-core';

import { createRuntimeCommandPort } from './command-port.js';
import { createRuntimeOutput } from './output.js';

/** Ports that a session's LiveRoom receives to talk to its experience. */
export type ExperiencePorts = Required<
  Pick<LiveRoomOptions, 'commands' | 'experience' | 'experiencePresence'>
>;

export interface LoadSessionExperience {
  roomSessionId: RoomSessionId;
  roomId: RoomId;
  /** `experience_key` and `experience_config` of the room, read by the server (ADR-0006). */
  key: string;
  configuration: unknown;
  /** Room locale (ADR-0011), handed to the experience as `context.locale`. */
  locale: Locale;
  /** Session participants at the moment of INITIALIZE; later ones arrive through presence notices. */
  participants: readonly ParticipantInfo[];
}

export type LoadSessionExperienceResult =
  | { ok: true; instance: ExperienceRuntimeInstance }
  | {
      ok: false;
      code: 'EXPERIENCE_NOT_FOUND' | 'INVALID_STATE_TRANSITION' | 'LOCALE_NOT_SUPPORTED';
    }
  | { ok: false; code: 'INVALID_CONFIGURATION'; fields: string[] };

/**
 * Experience instances of the sessions in progress, in memory only (ADR-0007).
 * One per `RoomSession` (ADR-0006). The instance does not depend on the LiveRoom: the room may leave memory
 * when it has no connections, and its experience and state continue; the session's next LiveRoom
 * receives the same ports. Closing the session discards the instance.
 */
export function createExperienceSessions(options: {
  registry: ExperienceRegistry;
  /** The session's LiveRoom in memory, if any (the gateway provides it). */
  rooms: (roomSessionId: RoomSessionId) => LiveRoom | undefined;
  generateId: () => string;
  /**
   * Failure of a presence notice, of DISPOSE or of a command that exceeded the deadline; the room keeps
   * working and the other sessions are not affected.
   */
  onError: (error: unknown, roomSessionId: RoomSessionId) => void;
  /** Deadlines for calls to the experience; the default is that of ADR-0007 (2 s per command, 5 s per step). */
  timeouts?: Partial<RuntimeTimeouts>;
}) {
  const instances = new Map<RoomSessionId, ExperienceRuntimeInstance>();
  /** Instances whose `experience.stopped` has already been announced to the screens: each is announced only once. */
  const stoppedAnnounced = new WeakSet<ExperienceRuntimeInstance>();
  /** Closed sessions: they never get an experience again in this process. */
  const ended = new Set<RoomSessionId>();
  /**
   * Sessions in which a Display has connected at least once (ADR-0008), kept here rather than in the LiveRoom, which
   * may leave memory between connections. In memory only: after a server restart the Display reconnects by itself.
   */
  const displaySeen = new Set<RoomSessionId>();

  /**
   * Lifecycle notice to the session's connections, with the instance's current state (ADR-0008).
   * Without a LiveRoom in memory or without an instance, there is no one to notify: whoever connects later receives the
   * estado no snapshot.
   */
  function announce(roomSessionId: RoomSessionId, notice: ExperienceLifecycleNotice): void {
    const instance = instances.get(roomSessionId);
    if (!instance) return;
    if (notice === 'experience.stopped') {
      if (stoppedAnnounced.has(instance)) return;
      stoppedAnnounced.add(instance);
    }
    options
      .rooms(roomSessionId)
      ?.publishExperienceLifecycle(notice, instance.manifest.key, instance.status);
  }

  /**
   * The instance went to STOPPED due to a failure (exception or deadline): the screens need to know, because the Runtime
   * starts rejecting commands with `EXPERIENCE_NOT_READY` and nothing else is published.
   */
  function announceIfStopped(roomSessionId: RoomSessionId): void {
    if (instances.get(roomSessionId)?.status === 'STOPPED')
      announce(roomSessionId, 'experience.stopped');
  }

  function presenceCall(roomSessionId: RoomSessionId, call: Promise<void> | undefined): void {
    void call?.catch((error: unknown) => {
      announceIfStopped(roomSessionId);
      options.onError(error, roomSessionId);
    });
  }

  return {
    /**
     * LOAD and INITIALIZE of the session's experience (docs/experience-sdk.md §5). Rejects with `INVALID_STATE_TRANSITION`
     * a second instance in the same session or an already closed session. If INITIALIZE fails,
     * the instance is discarded and the error propagates.
     */
    async load(params: LoadSessionExperience): Promise<LoadSessionExperienceResult> {
      const { roomSessionId } = params;
      if (ended.has(roomSessionId) || instances.has(roomSessionId)) {
        return { ok: false, code: 'INVALID_STATE_TRANSITION' };
      }
      const loaded = loadExperience({
        registry: options.registry,
        key: params.key,
        configuration: params.configuration,
        locale: params.locale,
        roomId: params.roomId,
        roomSessionId,
        experienceInstanceId: options.generateId(),
        output: createRuntimeOutput(params.key, () => options.rooms(roomSessionId)),
        ...(options.timeouts ? { timeouts: options.timeouts } : {}),
      });
      if (!loaded.ok) return loaded;
      const { instance } = loaded;
      // In the session before INITIALIZE: presence notices enter the instance queue after it.
      instances.set(roomSessionId, instance);
      try {
        await instance.initialize(params.participants);
      } catch (error) {
        if (instances.get(roomSessionId) === instance) instances.delete(roomSessionId);
        await instance.dispose().catch(() => undefined);
        throw error;
      }
      return { ok: true, instance };
    },

    get(roomSessionId: RoomSessionId): ExperienceRuntimeInstance | undefined {
      return instances.get(roomSessionId);
    },

    /** A Display has connected at least once in the session (ADR-0008). */
    displayConnected(roomSessionId: RoomSessionId): boolean {
      return displaySeen.has(roomSessionId);
    },

    /** The session experience was started and has not ended: RUNNING or PAUSED (ADR-0008). */
    inProgress(roomSessionId: RoomSessionId): boolean {
      const status = instances.get(roomSessionId)?.status;
      return status === 'RUNNING' || status === 'PAUSED';
    },

    announce,
    announceIfStopped,

    /**
     * Ports of the session's LiveRoom. Each call looks up the session's instance at that moment: without it,
     * commands receive `EXPERIENCE_NOT_READY`, the snapshot carries `experience: null` and presence
     * is not notified. The private state only goes to the snapshot of the owning Controller (ADR-0002).
     */
    portsFor(roomSessionId: RoomSessionId): ExperiencePorts {
      const current = () => instances.get(roomSessionId);
      return {
        commands: createRuntimeCommandPort(
          current,
          (error) => {
            options.onError(error, roomSessionId);
          },
          () => {
            announceIfStopped(roomSessionId);
          },
        ),
        experience: {
          getPublic: () => current()?.snapshot() ?? null,
          getPrivate: (participantId) => current()?.participantState(participantId),
        },
        experiencePresence: {
          joined: (participant) => {
            presenceCall(roomSessionId, current()?.participantJoined({ ...participant }));
          },
          reconnected: (participant) => {
            presenceCall(roomSessionId, current()?.participantReconnected({ ...participant }));
          },
          disconnected: (participantId) => {
            presenceCall(roomSessionId, current()?.participantDisconnected(participantId));
          },
          left: (participantId) => {
            presenceCall(roomSessionId, current()?.participantLeft(participantId));
          },
          displayAttached: () => {
            if (!ended.has(roomSessionId)) displaySeen.add(roomSessionId);
          },
        },
      };
    },

    /** Closed session: DISPOSE of the instance (stops it first if still active). */
    async dispose(roomSessionId: RoomSessionId): Promise<void> {
      ended.add(roomSessionId);
      displaySeen.delete(roomSessionId);
      const instance = instances.get(roomSessionId);
      instances.delete(roomSessionId);
      await instance?.dispose();
    },

    /** Process shutdown: the instances do not survive the restart (ADR-0007). */
    async disposeAll(): Promise<void> {
      const all = [...instances.entries()];
      instances.clear();
      await Promise.all(
        all.map(async ([roomSessionId, instance]) => {
          ended.add(roomSessionId);
          try {
            await instance.dispose();
          } catch (error) {
            options.onError(error, roomSessionId);
          }
        }),
      );
    },
  };
}

export type ExperienceSessions = ReturnType<typeof createExperienceSessions>;
