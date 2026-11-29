import type { Locale } from '@vuoo/i18n';
import type { RealtimeConnectionEnd } from '@vuoo/realtime-client';
import { describe, expect, it } from 'vitest';

import {
  describeEnd,
  describePairingError,
  displayTranslator,
  participantDensity,
} from './labels.js';

const LOCALES: readonly Locale[] = ['en-GB', 'pt-BR'];

describe('participantDensity', () => {
  it('reduz o tamanho conforme a lista cresce', () => {
    expect(participantDensity(0)).toBe('large');
    expect(participantDensity(12)).toBe('large');
    expect(participantDensity(13)).toBe('medium');
    expect(participantDensity(40)).toBe('medium');
    expect(participantDensity(41)).toBe('small');
    expect(participantDensity(100)).toBe('small');
  });
});

describe('describeEnd', () => {
  const ends: RealtimeConnectionEnd[] = [
    { reason: 'stopped' },
    { reason: 'left' },
    { reason: 'replaced' },
    { reason: 'unauthenticated' },
    { reason: 'rejected', code: 'SESSION_EXPIRED' },
    { reason: 'rejected', code: 'ROOM_NOT_OPEN' },
    { reason: 'rejected', code: 'UNAUTHENTICATED' },
    { reason: 'rejected', code: 'RATE_LIMITED' },
    { reason: 'room-closed', roomClosed: null },
    { reason: 'room-closed', roomClosed: 'closed' },
    { reason: 'room-closed', roomClosed: 'restarted' },
    { reason: 'room-closed', roomClosed: 'expired' },
    { reason: 'room-closed', roomClosed: 'shutdown' },
  ];

  it.each(LOCALES.flatMap((locale) => ends.map((end) => [locale, end] as const)))(
    'explains the end in %s: %o with a title and guidance',
    (locale, end) => {
      const copy = describeEnd(displayTranslator(locale), end);
      expect(copy.title.length).toBeGreaterThan(0);
      expect(copy.description.length).toBeGreaterThan(0);
    },
  );

  it.each(LOCALES)('distinguishes a closed room from a restarted one (%s)', (locale) => {
    const t = displayTranslator(locale);
    const title = (end: RealtimeConnectionEnd) => describeEnd(t, end).title;
    expect(title({ reason: 'room-closed', roomClosed: 'closed' })).toBe(
      t('display.end.roomClosed.title'),
    );
    expect(title({ reason: 'room-closed', roomClosed: 'restarted' })).toBe(
      t('display.end.roomRestarted.title'),
    );
    expect(title({ reason: 'rejected', code: 'SESSION_EXPIRED' })).toBe(
      t('display.end.credentialExpired.title'),
    );
  });

  it('puts the refused code into the rejection text as a parameter', () => {
    const copy = describeEnd(displayTranslator('en-GB'), {
      reason: 'rejected',
      code: 'RATE_LIMITED',
    });
    expect(copy.description).toBe('The server refused the connection (RATE_LIMITED).');
  });
});

describe('describePairingError', () => {
  const failures = [
    'PAIRING_CODE_INVALID',
    'PAIRING_CODE_EXPIRED',
    'RATE_LIMITED',
    'INVALID_MESSAGE',
    'NETWORK_ERROR',
    'INVALID_RESPONSE',
    'INTERNAL_ERROR',
  ] as const;

  it.each(LOCALES.flatMap((locale) => failures.map((failure) => [locale, failure] as const)))(
    'says something useful in %s for %s',
    (locale, failure) => {
      expect(describePairingError(displayTranslator(locale), failure).length).toBeGreaterThan(0);
    },
  );

  it.each(LOCALES)('tells a wrong code from an expired one (%s)', (locale) => {
    const t = displayTranslator(locale);
    expect(describePairingError(t, 'PAIRING_CODE_INVALID')).not.toBe(
      describePairingError(t, 'PAIRING_CODE_EXPIRED'),
    );
  });

  it('never exposes an internal code to the person at the screen', () => {
    const t = displayTranslator('en-GB');
    expect(describePairingError(t, 'INTERNAL_ERROR')).not.toContain('INTERNAL_ERROR');
  });
});
