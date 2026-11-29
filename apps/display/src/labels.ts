import type { ErrorCode, ParticipantPresence, RoomStatus } from '@vuoo/contracts';
import type { ExperienceUiInstanceStatus } from '@vuoo/experience-sdk/client';
import { createPlatformTranslator, negotiateLocale } from '@vuoo/i18n';
import type { Locale, NamespaceKey, Translator } from '@vuoo/i18n';
import type { RealtimeConnectionEnd } from '@vuoo/realtime-client';

// Display texts for the states the server reports. Presentation only: every string is a catalog key
// (`display.*`), resolved in the room locale once the room is known, else in the browser's.

export type DisplayKey = NamespaceKey<'display'>;
export type DisplayTranslator = Translator<DisplayKey>;

const TRANSLATORS: Readonly<Record<Locale, DisplayTranslator>> = {
  'en-GB': createPlatformTranslator('en-GB', ['display']),
  'pt-BR': createPlatformTranslator('pt-BR', ['display']),
};

/** The browser's language, negotiated to a supported locale (en-GB when none matches). */
export function browserLocale(): Locale {
  return negotiateLocale(typeof navigator === 'undefined' ? undefined : navigator.languages);
}

/** Translator for the room locale; before it is known (credential form, connecting), the browser's. */
export function displayTranslator(locale?: Locale | null): DisplayTranslator {
  return TRANSLATORS[locale ?? browserLocale()];
}

export const ROOM_STATUS_KEY: Record<RoomStatus, DisplayKey> = {
  DRAFT: 'display.roomStatus.draft',
  OPEN: 'display.roomStatus.open',
  CLOSED: 'display.roomStatus.closed',
  ARCHIVED: 'display.roomStatus.archived',
};

export const INSTANCE_STATUS_KEY: Record<ExperienceUiInstanceStatus, DisplayKey> = {
  NOT_STARTED: 'display.instance.notStarted',
  LOADED: 'display.instance.loaded',
  READY: 'display.instance.ready',
  RUNNING: 'display.instance.running',
  PAUSED: 'display.instance.paused',
  FINISHED: 'display.instance.finished',
  STOPPED: 'display.instance.stopped',
};

export const PRESENCE_KEY: Record<ParticipantPresence, DisplayKey> = {
  JOINING: 'display.presence.joining',
  CONNECTED: 'display.presence.connected',
  DISCONNECTED: 'display.presence.disconnected',
  LEFT: 'display.presence.left',
  EXPIRED: 'display.presence.expired',
};

/** Participant list density: with many people, each name takes less space. */
export type ParticipantDensity = 'large' | 'medium' | 'small';

export function participantDensity(count: number): ParticipantDensity {
  if (count <= 12) return 'large';
  if (count <= 40) return 'medium';
  return 'small';
}

/** Why the pairing exchange failed: a code from the server, or a failure to reach it. */
export type PairingFailure = ErrorCode | 'NETWORK_ERROR' | 'INVALID_RESPONSE';

const PAIRING_ERROR_KEY: Partial<Record<PairingFailure, DisplayKey>> = {
  PAIRING_CODE_INVALID: 'display.pairing.error.invalid',
  PAIRING_CODE_EXPIRED: 'display.pairing.error.expired',
  RATE_LIMITED: 'display.pairing.error.rateLimited',
  INVALID_MESSAGE: 'display.pairing.error.malformed',
  NETWORK_ERROR: 'display.pairing.error.network',
};

/** What to tell the person typing the code. Every other failure is the generic text: no internal detail. */
export function describePairingError(t: DisplayTranslator, failure: PairingFailure): string {
  return t(PAIRING_ERROR_KEY[failure] ?? 'display.pairing.error.generic');
}

export interface EndCopy {
  title: string;
  description: string;
}

function copy(t: DisplayTranslator, prefix: string): EndCopy {
  return {
    title: t(`${prefix}.title` as DisplayKey),
    description: t(`${prefix}.description` as DisplayKey),
  };
}

const ROOM_CLOSED_PREFIX = {
  closed: 'display.end.roomClosed',
  restarted: 'display.end.roomRestarted',
  expired: 'display.end.roomExpired',
  shutdown: 'display.end.serverShutdown',
} as const;

const REJECTION_PREFIX: Partial<Record<ErrorCode, string>> = {
  SESSION_EXPIRED: 'display.end.credentialExpired',
  ROOM_NOT_OPEN: 'display.end.roomNotOpen',
  UNAUTHENTICATED: 'display.end.invalidCredential',
};

/** What to show when the connection has stopped trying. */
export function describeEnd(t: DisplayTranslator, end: RealtimeConnectionEnd): EndCopy {
  switch (end.reason) {
    case 'room-closed':
      return copy(t, ROOM_CLOSED_PREFIX[end.roomClosed ?? 'closed']);
    case 'rejected': {
      const prefix = REJECTION_PREFIX[end.code];
      if (prefix) return copy(t, prefix);
      return {
        title: t('display.end.rejected.title'),
        description: t('display.end.rejected.description', { code: end.code }),
      };
    }
    case 'unauthenticated':
      return copy(t, 'display.end.invalidCredential');
    case 'replaced':
      return copy(t, 'display.end.replaced');
    case 'left':
    case 'stopped':
      return copy(t, 'display.end.stopped');
  }
}
