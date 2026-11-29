import {
  DEFAULT_ERROR_MESSAGES,
  experienceDataSchema,
  experienceMessageNameSchema,
  DEFAULT_LOCALE,
  type ClientMessageOf,
  type Locale,
  type ServerMessage,
} from '@vuoo/contracts';

import type { ExperienceEvent } from '../types.js';
import { createSessionTranslator, type ExperienceCatalogs } from './translation.js';
import type {
  ExperienceUiCommandResult,
  ExperienceUiContext,
  ExperienceUiParticipant,
  ExperienceUiSnapshot,
  ExperienceUiViewer,
} from './ui.js';

/**
 * Experience client of the web apps (docs/experience-sdk.md §10.1): applies the server messages
 * to the room's experience and hands the `mount` context to the interfaces. It opens no connection: the shell
 * forwards the realtime connection messages (`receive`) and the sending (`send`, usually
 * `connection.send`). Nothing here decides state or results; everything comes from the server.
 */

export type ExperienceClientMessageType =
  'controller.command' | 'host.command' | 'room.snapshot.request';

/**
 * The realtime connection the client rides on (ADR-0008): a Display, a Controller (with a seat, maybe also with host
 * rights) or a host without a seat. `host` mounts the `controller` entrypoint, in host mode.
 */
export type ExperienceClientRole = 'display' | 'controller' | 'host';

/** Sends an already authenticated message and returns the `messageId`, or `null` if there is no connection. */
export type ExperienceClientSend = <T extends ExperienceClientMessageType>(
  type: T,
  payload: ClientMessageOf<T>['payload'],
) => string | null;

export interface ExperienceClientOptions {
  role: ExperienceClientRole;
  send: ExperienceClientSend;
  /**
   * Room locale known before the first snapshot (the Controller gets it in the join response). The snapshot's
   * `room.locale` replaces it; without either, `en-GB`.
   */
  locale?: Locale;
  /**
   * Builds the join URL from the room's public code (SDK 1.2): the platform knows where its join page lives. The
   * Display passes it, and the host client that shows the creator's big screen (ADR-0008); the experience gets
   * `context.join`.
   */
  joinUrlFor?: (publicCode: string) => string;
}

/** Context of a mount; `close` releases the listeners the interface left behind and ends sending. */
export interface ExperienceUiSession {
  context: ExperienceUiContext;
  /**
   * Merges the catalogs exported by the experience entrypoint into `context.t`. `mountExperienceUi` calls it right
   * after downloading the module and before `mount`; the function in the context is stable.
   */
  useCatalogs(catalogs: ExperienceCatalogs | undefined): void;
  close(): void;
}

export interface ExperienceClient {
  /** Valid server message, in arrival order (the `onMessage` of the realtime connection). */
  receive(message: ServerMessage): void;
  /** Connection state; when it drops, commands without a reply end with `CONNECTION_LOST`. */
  setConnection(status: 'connected' | 'reconnecting'): void;
  /** Experience loaded in the session, or `null`; the shell picks the entrypoint by it. */
  readonly experienceKey: string | null;
  /** Room locale (ADR-0011): from the last `room.snapshot`, else the `locale` option, else `en-GB`. */
  readonly locale: Locale;
  /** Loose functions (no `this`): serve `useSyncExternalStore` directly. */
  getSnapshot: () => ExperienceUiSnapshot;
  subscribe: (listener: () => void) => () => void;
  /** Context to mount the current experience's interface; `null` when no experience is loaded. */
  /**
   * `screen: 'display'` on a host client mounts the big screen over the creator's connection (SDK 1.3; ADR-0008): the
   * mount is a Display in every way (no viewer rights, no commands, the join link), it only travels on the host
   * connection. Ignored on other clients.
   */
  createUiSession(options?: { screen?: 'display' }): ExperienceUiSession | null;
  dispose(): void;
}

const COMMAND_MESSAGE = {
  controller: 'controller.command',
  host: 'host.command',
} as const;

function failure(
  code: Extract<ExperienceUiCommandResult, { ok: false }>['code'],
  retryable: boolean,
  message?: string,
): ExperienceUiCommandResult {
  const fallback =
    code === 'NOT_CONNECTED'
      ? 'Not connected'
      : code === 'CONNECTION_LOST'
        ? 'The connection was lost before the reply'
        : DEFAULT_ERROR_MESSAGES[code];
  return { ok: false, code, message: message ?? fallback, retryable };
}

export function createExperienceClient(options: ExperienceClientOptions): ExperienceClient {
  const { role, send } = options;

  let locale: Locale = options.locale ?? DEFAULT_LOCALE;
  /** Public code from the last `room.snapshot` (Display and Host only). */
  let publicCode: string | null = null;
  let experienceKey: string | null = null;
  let configuration: unknown = null;
  let me: { participantId: string; nickname: string } | undefined;
  /** From the last snapshot; before it, what the connection kind implies. */
  let viewer: ExperienceUiViewer = { participantId: null, isHost: role === 'host' };
  /** Last applied versions; the client discards an update with a lower or equal version (docs/realtime-protocol.md §8). */
  let publicVersion = -1;
  let privateVersion = -1;
  let disposed = false;
  let snapshot: ExperienceUiSnapshot = {
    instanceStatus: 'NOT_STARTED',
    connection: 'reconnecting',
    participants: [],
    publicState: null,
    privateState: null,
  };

  const listeners = new Set<() => void>();
  const eventListeners = new Set<(key: string, event: ExperienceEvent) => void>();
  const pending = new Map<string, (result: ExperienceUiCommandResult) => void>();

  function update(next: Partial<ExperienceUiSnapshot>): void {
    snapshot = { ...snapshot, ...next };
    for (const listener of [...listeners]) listener();
  }

  function settle(messageId: string, result: ExperienceUiCommandResult): void {
    const resolve = pending.get(messageId);
    if (!resolve) return;
    pending.delete(messageId);
    resolve(result);
  }

  function failPending(): void {
    for (const id of [...pending.keys()]) settle(id, failure('CONNECTION_LOST', true));
  }

  function upsert(participant: ExperienceUiParticipant, remove: boolean): void {
    if (role === 'controller' && participant.participantId !== me?.participantId) return;
    const others = snapshot.participants.filter(
      (p) => p.participantId !== participant.participantId,
    );
    const known = others.length !== snapshot.participants.length;
    if (remove) {
      if (known) update({ participants: others });
      return;
    }
    if (!known) {
      update({ participants: [...snapshot.participants, { ...participant }] });
      return;
    }
    update({
      participants: snapshot.participants.map((p) =>
        p.participantId === participant.participantId ? { ...participant } : p,
      ),
    });
  }

  function receive(message: ServerMessage): void {
    if (disposed) return;
    switch (message.type) {
      case 'connection.accepted':
        if (message.payload.participant) me = { ...message.payload.participant };
        update({ connection: 'connected' });
        return;
      case 'command.ack':
        settle(message.payload.correlationId, { ok: true });
        return;
      case 'protocol.error':
        if (message.payload.correlationId !== null) {
          settle(
            message.payload.correlationId,
            failure(message.payload.code, message.payload.retryable, message.payload.message),
          );
        }
        return;
      case 'room.snapshot': {
        const { experience, participants, self, room } = message.payload;
        if (room.locale) locale = room.locale;
        if (room.publicCode !== undefined) publicCode = room.publicCode;
        if (self) me = { participantId: self.participantId, nickname: self.nickname };
        // The Display never has a viewer: it neither plays nor hosts, whatever a snapshot says.
        if (role !== 'display') {
          viewer = message.payload.viewer
            ? { ...message.payload.viewer }
            : { participantId: me?.participantId ?? null, isHost: role === 'host' };
        }
        experienceKey = experience?.key ?? null;
        configuration = experience?.configuration ?? null;
        publicVersion = experience?.stateVersion ?? -1;
        privateVersion = publicVersion;
        update({
          instanceStatus: experience?.status ?? 'NOT_STARTED',
          participants: (participants ?? (self ? [self] : [])).map((p) => ({ ...p })),
          publicState: experience?.state ?? null,
          privateState: role === 'controller' ? (experience?.privateState ?? null) : null,
        });
        return;
      }
      case 'room.participant.joined':
      case 'room.participant.updated':
      case 'room.participant.disconnected':
      case 'room.participant.reconnected':
        upsert(message.payload.participant, false);
        return;
      case 'room.participant.left':
      case 'room.participant.expired':
        upsert(message.payload.participant, true);
        return;
      case 'experience.loaded':
      case 'experience.ready':
      case 'experience.started':
      case 'experience.paused':
      case 'experience.resumed':
      case 'experience.finished':
      case 'experience.stopped':
        if (message.payload.key !== experienceKey) {
          // New experience in the session: the snapshot brings its configuration and state.
          send('room.snapshot.request', {});
          return;
        }
        update({ instanceStatus: message.payload.status });
        return;
      case 'experience.state.updated':
        if (message.payload.key !== experienceKey) return;
        if (message.payload.stateVersion <= publicVersion) return;
        publicVersion = message.payload.stateVersion;
        update({ publicState: message.payload.state });
        return;
      case 'experience.participant_state.updated':
        if (role !== 'controller' || message.payload.key !== experienceKey) return;
        if (message.payload.stateVersion <= privateVersion) return;
        privateVersion = message.payload.stateVersion;
        update({ privateState: message.payload.state });
        return;
      case 'experience.event': {
        const { key, event } = message.payload;
        if (key !== experienceKey) return;
        const delivered: ExperienceEvent = { ...event, sequence: message.sequence };
        for (const listener of [...eventListeners]) listener(key, delivered);
        return;
      }
      case 'connection.rejected':
      case 'room.status.changed':
      case 'room.closed':
        // Handled by the shell (join, connection notices and closing).
        return;
    }
  }

  function sendCommand(type: string, payload: unknown): Promise<ExperienceUiCommandResult> {
    if (role === 'display') return Promise.resolve(failure('FORBIDDEN', false));
    const name = experienceMessageNameSchema.safeParse(type);
    const data = experienceDataSchema.safeParse(payload);
    if (!name.success || !data.success) {
      return Promise.resolve(failure('INVALID_EXPERIENCE_COMMAND', false));
    }
    const messageId = send(COMMAND_MESSAGE[role], { command: name.data, data: data.data });
    if (messageId === null) return Promise.resolve(failure('NOT_CONNECTED', true));
    return new Promise((resolve) => pending.set(messageId, resolve));
  }

  return {
    receive,
    setConnection(status) {
      if (disposed || snapshot.connection === status) return;
      if (status === 'reconnecting') failPending();
      update({ connection: status });
    },
    get experienceKey() {
      return experienceKey;
    },
    get locale() {
      return locale;
    },
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    createUiSession(sessionOptions = {}) {
      if (disposed || experienceKey === null) return null;
      const key = experienceKey;
      // The creator's big screen (ADR-0008): a host connection showing the Display, which only watches.
      const asDisplay =
        role === 'display' || (role === 'host' && sessionOptions.screen === 'display');
      let closed = false;
      const own = new Set<() => void>();
      const track = (remove: () => void) => {
        own.add(remove);
        return () => {
          own.delete(remove);
          remove();
        };
      };
      const translator = createSessionTranslator(locale);
      const context: ExperienceUiContext = {
        role: asDisplay ? 'display' : 'controller',
        experienceKey: key,
        locale,
        t: translator.t,
        configuration,
        ...(role === 'controller' && me ? { me: { ...me } } : {}),
        viewer: asDisplay ? { participantId: null, isHost: false } : { ...viewer },
        join:
          asDisplay && publicCode !== null && options.joinUrlFor
            ? { url: options.joinUrlFor(publicCode), publicCode }
            : null,
        getSnapshot: () => snapshot,
        subscribe(listener) {
          if (closed) return () => undefined;
          listeners.add(listener);
          return track(() => listeners.delete(listener));
        },
        onEvent(listener) {
          if (closed) return () => undefined;
          // Only events of the mounted experience: another experience in the session mounts another interface.
          const forward = (eventKey: string, event: ExperienceEvent) => {
            if (eventKey === key) listener(event);
          };
          eventListeners.add(forward);
          return track(() => eventListeners.delete(forward));
        },
        sendCommand(type, payload) {
          if (closed || experienceKey !== key) {
            return Promise.resolve(failure('NOT_CONNECTED', false));
          }
          if (asDisplay) return Promise.resolve(failure('FORBIDDEN', false));
          return sendCommand(type, payload);
        },
      };
      return {
        context,
        useCatalogs: (catalogs) => {
          translator.useCatalogs(catalogs);
        },
        close() {
          closed = true;
          for (const remove of [...own]) remove();
          own.clear();
        },
      };
    },
    dispose() {
      if (disposed) return;
      failPending();
      disposed = true;
      listeners.clear();
      eventListeners.clear();
    },
  };
}
