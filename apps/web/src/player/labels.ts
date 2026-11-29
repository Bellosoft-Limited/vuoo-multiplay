import type { ErrorCode } from '@vuoo/contracts';
import { createPlatformTranslator, negotiateLocale } from '@vuoo/i18n';
import type { Locale, NamespaceKey, Translator } from '@vuoo/i18n';
import type { RealtimeConnectionEnd } from '@vuoo/realtime-client';

import type { JoinError, JoinFieldProblem } from './join-api.js';

// Controller texts for joining and for the end of the session. Presentation only: every string is a
// catalog key (`controller.*`), resolved in the room locale once it is known, else in the browser's.

export type ControllerKey = NamespaceKey<'controller'>;
export type ControllerTranslator = Translator<ControllerKey>;

const TRANSLATORS: Readonly<Record<Locale, ControllerTranslator>> = {
  'en-GB': createPlatformTranslator('en-GB', ['controller']),
  'pt-BR': createPlatformTranslator('pt-BR', ['controller']),
};

/** The browser's language, negotiated to a supported locale (en-GB when none matches). */
export function browserLocale(): Locale {
  return negotiateLocale(typeof navigator === 'undefined' ? undefined : navigator.languages);
}

/** Translator for the room locale; before it is known (join form, connecting), the browser's. */
export function controllerTranslator(locale?: Locale | null): ControllerTranslator {
  return TRANSLATORS[locale ?? browserLocale()];
}

export interface Copy {
  title: string;
  description: string;
}

export function describeJoinProblem(t: ControllerTranslator, problem: JoinFieldProblem): string {
  if (problem.field === 'publicCode') return t('controller.join.problem.code');
  switch (problem.reason) {
    case 'TOO_SHORT':
      return t('controller.join.problem.nicknameTooShort');
    case 'TOO_LONG':
      return t('controller.join.problem.nicknameTooLong');
    case 'INVALID_CHARACTERS':
      return t('controller.join.problem.nicknameInvalidCharacters');
    case 'OTHER':
      return t('controller.join.problem.nicknameOther');
  }
}

const JOIN_ERROR_KEY: Partial<Record<JoinError['code'], ControllerKey>> = {
  INVALID_MESSAGE: 'controller.join.error.invalidMessage',
  ROOM_NOT_FOUND: 'controller.join.error.roomNotFound',
  ROOM_NOT_OPEN: 'controller.join.error.roomNotOpen',
  ROOM_FULL: 'controller.join.error.roomFull',
  RATE_LIMITED: 'controller.join.error.rateLimited',
  NETWORK_ERROR: 'controller.join.error.network',
};

export function describeJoinError(t: ControllerTranslator, code: JoinError['code']): string {
  return t(JOIN_ERROR_KEY[code] ?? 'controller.join.error.generic');
}

function copy(t: ControllerTranslator, prefix: string): Copy {
  return {
    title: t(`${prefix}.title` as ControllerKey),
    description: t(`${prefix}.description` as ControllerKey),
  };
}

const ROOM_CLOSED_PREFIX = {
  closed: 'controller.end.roomClosed',
  restarted: 'controller.end.roomRestarted',
  expired: 'controller.end.roomExpired',
  shutdown: 'controller.end.serverShutdown',
} as const;

const SESSION_LOST = 'controller.end.sessionLost';

const REJECTION_PREFIX: Partial<Record<ErrorCode, string>> = {
  SESSION_EXPIRED: SESSION_LOST,
  ROOM_NOT_OPEN: 'controller.end.roomNotOpen',
  UNAUTHENTICATED: SESSION_LOST,
};

/** What to show when the connection stopped trying and the person needs to join again. */
export function describeEnd(t: ControllerTranslator, end: RealtimeConnectionEnd): Copy {
  switch (end.reason) {
    case 'room-closed':
      return copy(t, ROOM_CLOSED_PREFIX[end.roomClosed ?? 'closed']);
    case 'rejected':
      return copy(t, REJECTION_PREFIX[end.code] ?? 'controller.end.rejected');
    case 'unauthenticated':
      return copy(t, SESSION_LOST);
    case 'replaced':
      return copy(t, 'controller.end.replaced');
    case 'left':
      return copy(t, 'controller.end.left');
    case 'stopped':
      return copy(t, 'controller.end.stopped');
  }
}
