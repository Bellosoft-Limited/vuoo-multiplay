import type { ErrorCode, ExperienceStatus, Locale, ParticipantPresence } from '@vuoo/contracts';
import type { Catalogs, Translator } from '@vuoo/i18n';

import type { ExperienceEvent } from '../types.js';

// Contract of the experience interfaces (docs/experience-sdk.md §10.1, ADR-0009). Independent of React: the experience
// receives an element and a client context, draws however it wants and returns the unmount function.

/**
 * The entrypoint being mounted (ADR-0008): `display` for the big screen and `controller` for the phone, in player mode,
 * host mode or both (see `viewer`). There is no `admin` entrypoint.
 */
export type ExperienceUiRole = 'display' | 'controller';

/**
 * Who is viewing the phone screen (ADR-0008), filled by the platform from the server snapshot, never from the URL or
 * local storage: the participant of the connection (`null` for a host without a seat) and whether the connection
 * carries host rights. The Display is always `{ participantId: null, isHost: false }`.
 */
export interface ExperienceUiViewer {
  participantId: string | null;
  isHost: boolean;
}

/** Public way into the room (SDK 1.2): the URL behind the QR Code and the code people can type. */
export interface ExperienceUiJoin {
  url: string;
  publicCode: string;
}

/** States of docs/domain-model.md §8, plus `NOT_STARTED` while the session has no experience loaded. */
export type ExperienceUiInstanceStatus = 'NOT_STARTED' | ExperienceStatus;

export interface ExperienceUiParticipant {
  participantId: string;
  nickname: string;
  presence: ParticipantPresence;
}

export interface ExperienceUiSnapshot<TPublic = unknown, TPrivate = unknown> {
  instanceStatus: ExperienceUiInstanceStatus;
  connection: 'connected' | 'reconnecting';
  /** Display and host without a seat: all participants; Controller: only its own. */
  participants: readonly ExperienceUiParticipant[];
  publicState: TPublic | null;
  /** Controller only: the participant's own private state. */
  privateState: TPrivate | null;
}

/**
 * Result of `sendCommand`. The server decides (`command.ack` or `protocol.error`); the codes
 * `NOT_CONNECTED` (nothing was sent) and `CONNECTION_LOST` (the connection dropped before the reply; the command
 * may have been applied) belong to the client itself.
 */
export type ExperienceUiCommandResult =
  | { ok: true }
  | {
      ok: false;
      code: ErrorCode | 'NOT_CONNECTED' | 'CONNECTION_LOST';
      message: string;
      retryable: boolean;
    };

export interface ExperienceUiContext<TPublic = unknown, TPrivate = unknown> {
  readonly role: ExperienceUiRole;
  readonly experienceKey: string;
  /**
   * Locale of the room (ADR-0011, SDK 1.1), the same on every screen regardless of the device language. It is
   * fixed when the room is created and no operation changes it, so a mount never sees it change.
   */
  readonly locale: Locale;
  /**
   * Translator over the catalogs the entrypoint exports (`catalogs`) merged with the platform `common` and `ui`
   * namespaces, resolved for `locale`. A missing key falls back to `en-GB`, then to the key itself. Interfaces never
   * build sentences from fragments: they pass parameters (docs/localization.md).
   */
  readonly t: Translator;
  /** Normalized configuration of the instance, from the snapshot (ADR-0009); `null` if the server did not send it. */
  readonly configuration: unknown;
  /** Controller with a seat only. */
  readonly me?: { participantId: string; nickname: string };
  /**
   * Who is viewing (ADR-0008): player mode when `participantId` is set, host mode when `isHost`, both when both. Fixed
   * for the mount: the platform remounts the interface if it ever changes.
   */
  readonly viewer: ExperienceUiViewer;
  /**
   * How people join this room (SDK 1.2): the public join URL and code, for the Display. The experience decides
   * where to show them (`createJoinQr` draws the QR Code). Absent or `null` when the room has no code or the screen is
   * not a Display. The code is not a credential (ADR-0006).
   */
  readonly join?: ExperienceUiJoin | null;
  getSnapshot(): ExperienceUiSnapshot<TPublic, TPrivate>;
  /** The snapshot is immutable: each change creates a new object (serves `useSyncExternalStore`). */
  subscribe(listener: () => void): () => void;
  onEvent(listener: (event: ExperienceEvent) => void): () => void;
  /** Goes through the same envelope, authorization and validation of the server; the interface does not decide results. */
  sendCommand(type: string, payload: unknown): Promise<ExperienceUiCommandResult>;
}

/** Draws the interface in `element` and returns the unmount function, which removes everything it created. */
export type MountExperienceUi = (element: HTMLElement, context: ExperienceUiContext) => () => void;

/** What each `display` or `controller` entrypoint exports. */
export interface ExperienceUiModule {
  mount: MountExperienceUi;
  /**
   * Catalogs of the experience, one per locale (`experiences/<game>/locales/<locale>.json`; keys start with the
   * game namespace). The SDK client merges them into `context.t`. Optional for an interface without text.
   */
  catalogs?: Catalogs;
}
