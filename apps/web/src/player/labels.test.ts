import type { Locale } from '@vuoo/i18n';
import type { RealtimeConnectionEnd } from '@vuoo/realtime-client';
import { describe, expect, it } from 'vitest';

import {
  controllerTranslator,
  describeEnd,
  describeJoinError,
  describeJoinProblem,
} from './labels.js';

const LOCALES: readonly Locale[] = ['en-GB', 'pt-BR'];

describe('describeEnd', () => {
  const ends: RealtimeConnectionEnd[] = [
    { reason: 'stopped' },
    { reason: 'left' },
    { reason: 'replaced' },
    { reason: 'unauthenticated' },
    { reason: 'room-closed', roomClosed: null },
    { reason: 'room-closed', roomClosed: 'closed' },
    { reason: 'room-closed', roomClosed: 'restarted' },
    { reason: 'room-closed', roomClosed: 'expired' },
    { reason: 'room-closed', roomClosed: 'shutdown' },
    { reason: 'rejected', code: 'SESSION_EXPIRED' },
    { reason: 'rejected', code: 'ROOM_NOT_OPEN' },
    { reason: 'rejected', code: 'UNAUTHENTICATED' },
    { reason: 'rejected', code: 'INTERNAL_ERROR' },
  ];

  it.each(LOCALES.flatMap((locale) => ends.map((end) => [locale, end] as const)))(
    'has a title and description in %s for %j, without exposing the error code',
    (locale, end) => {
      const copy = describeEnd(controllerTranslator(locale), end);
      expect(copy.title).not.toBe('');
      expect(copy.description).not.toBe('');
      expect(`${copy.title} ${copy.description}`).not.toMatch(/[A-Z]{3,}_[A-Z_]+/);
    },
  );

  it.each(LOCALES)('distinguishes a closed room from a lost session (%s)', (locale) => {
    const t = controllerTranslator(locale);
    expect(describeEnd(t, { reason: 'room-closed', roomClosed: 'closed' }).title).toBe(
      t('controller.end.roomClosed.title'),
    );
    expect(describeEnd(t, { reason: 'rejected', code: 'SESSION_EXPIRED' }).title).toBe(
      t('controller.end.sessionLost.title'),
    );
  });

  it('uses the room locale, not the browser one', () => {
    const pt = describeEnd(controllerTranslator('pt-BR'), { reason: 'left' }).title;
    expect(pt).not.toBe('You left the room');
    expect(pt).not.toMatch(/^controller\./);
    expect(describeEnd(controllerTranslator('en-GB'), { reason: 'left' }).title).toBe(
      'You left the room',
    );
  });
});

describe('join texts', () => {
  it.each(LOCALES)('each server refusal has its own phrase in %s', (locale) => {
    const t = controllerTranslator(locale);
    const codes = [
      'ROOM_NOT_FOUND',
      'ROOM_NOT_OPEN',
      'ROOM_FULL',
      'RATE_LIMITED',
      'NETWORK_ERROR',
    ] as const;
    const texts = codes.map((code) => describeJoinError(t, code));
    expect(new Set(texts).size).toBe(codes.length);
    expect(describeJoinError(t, 'INTERNAL_ERROR')).toBe(t('controller.join.error.generic'));
  });

  it.each(LOCALES)('explains each field problem in %s', (locale) => {
    const t = controllerTranslator(locale);
    expect(describeJoinProblem(t, { field: 'publicCode' })).toBe(t('controller.join.problem.code'));
    expect(describeJoinProblem(t, { field: 'nickname', reason: 'TOO_SHORT' })).toContain('2');
    expect(describeJoinProblem(t, { field: 'nickname', reason: 'TOO_LONG' })).toContain('20');
    expect(describeJoinProblem(t, { field: 'nickname', reason: 'INVALID_CHARACTERS' })).toBe(
      t('controller.join.problem.nicknameInvalidCharacters'),
    );
    expect(describeJoinProblem(t, { field: 'nickname', reason: 'OTHER' })).toBe(
      t('controller.join.problem.nicknameOther'),
    );
  });

  it('translates the join problems into pt-BR differently from en-GB', () => {
    const pt = controllerTranslator('pt-BR');
    const en = controllerTranslator('en-GB');
    expect(describeJoinProblem(pt, { field: 'publicCode' })).not.toBe(
      describeJoinProblem(en, { field: 'publicCode' }),
    );
    expect(describeJoinError(pt, 'INTERNAL_ERROR')).not.toBe(
      describeJoinError(en, 'INTERNAL_ERROR'),
    );
  });
});
