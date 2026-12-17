import { describe, expect, it } from 'vitest';
import {
  adminRealtimeCredentialResponseSchema,
  createRoomRequestSchema,
  displayPairingCodeResponseSchema,
  displayPairRequestSchema,
  displayPairResponseSchema,
  experienceListResponseSchema,
  roomSessionStartedResponseSchema,
  roomListResponseSchema,
  roomSummarySchema,
} from './rooms.js';

const room = {
  id: '019a5b3e-7c1d-7a00-8000-000000000001',
  publicCode: 'ABC234',
  name: 'Activation',
  status: 'DRAFT',
  experienceKey: 'vuoo.sample',
  locale: 'pt-BR',
  maxParticipants: 100,
  visibility: 'private',
  createdAt: '2026-11-06T10:00:00.000Z',
};

describe('roomSummarySchema', () => {
  it('accepts the room summary', () => {
    expect(roomListResponseSchema.safeParse({ rooms: [room] }).success).toBe(true);
  });

  it('does not expose the creator or the experience configuration', () => {
    const parsed = roomSummarySchema.parse({ ...room, createdBy: 'x', experienceConfig: {} });
    expect(parsed).not.toHaveProperty('createdBy');
    expect(parsed).not.toHaveProperty('experienceConfig');
  });

  it.each([
    ['code with ambiguous character', { publicCode: 'ABC0DE' }],
    ['unknown status', { status: 'PAUSED' }],
    ['non-positive limit', { maxParticipants: 0 }],
    ['unsupported locale', { locale: 'fr-FR' }],
    ['missing locale', { locale: undefined }],
  ])('rejects %s', (_caso, override) => {
    expect(roomSummarySchema.safeParse({ ...room, ...override }).success).toBe(false);
  });
});

describe('createRoomRequestSchema locale (ADR-0011)', () => {
  const request = { name: 'Activation', experienceKey: 'vuoo.sample' };

  it('accepts each supported locale', () => {
    for (const locale of ['en-GB', 'pt-BR']) {
      expect(createRoomRequestSchema.parse({ ...request, locale }).locale).toBe(locale);
    }
  });

  it('defaults to en-GB for a client that does not send it', () => {
    expect(createRoomRequestSchema.parse(request).locale).toBe('en-GB');
  });

  it.each([['pt'], ['pt-br'], ['fr-FR'], [''], [42], [null]])('rejects locale %j', (locale) => {
    expect(createRoomRequestSchema.safeParse({ ...request, locale }).success).toBe(false);
  });
});

describe('adminRealtimeCredentialResponseSchema', () => {
  const valid = {
    credential: 'x'.repeat(43),
    expiresAt: '2026-11-06T10:01:00.000Z',
  };

  it('accepts credential and expiry', () => {
    expect(adminRealtimeCredentialResponseSchema.safeParse(valid).success).toBe(true);
  });

  it.each([
    ['short credential', { credential: 'curta' }],
    ['expiry without an ISO date', { expiresAt: 'tomorrow' }],
    ['extra room session field', { roomSessionId: '019a5b3e-7c1d-7a00-8000-000000000001' }],
  ])('rejects %s', (_caso, override) => {
    expect(adminRealtimeCredentialResponseSchema.safeParse({ ...valid, ...override }).success).toBe(
      false,
    );
  });
});

describe('experienceListResponseSchema', () => {
  const experience = {
    key: 'vuoo.sample',
    name: 'Sample',
    titleKey: 'sample.catalog.title',
    descriptionKey: 'sample.catalog.description',
    locales: ['en-GB', 'pt-BR'],
    players: { min: 2, max: 2 },
    presentation: { display: 'required' },
    hostActions: [],
    configurationSchema: { type: 'object', properties: {} },
  };

  it('accepts the experience with the configuration JSON Schema', () => {
    expect(experienceListResponseSchema.safeParse({ experiences: [experience] }).success).toBe(
      true,
    );
  });

  it('carries the catalog keys, never text, so the form shows the title and description in the UI locale', () => {
    const withoutKeys = { ...experience, titleKey: undefined, descriptionKey: undefined };
    expect(experienceListResponseSchema.safeParse({ experiences: [withoutKeys] }).success).toBe(
      false,
    );
    const withText = { ...experience, descriptionKey: 'A game for two.' };
    expect(experienceListResponseSchema.safeParse({ experiences: [withText] }).success).toBe(false);
  });

  it('requires the players, so the creation form knows whether to ask for a participant limit', () => {
    const without = { ...experience, players: undefined };
    expect(experienceListResponseSchema.safeParse({ experiences: [without] }).success).toBe(false);
  });

  it('requires the configuration JSON Schema', () => {
    const semSchema = { key: experience.key, name: experience.name };
    expect(experienceListResponseSchema.safeParse({ experiences: [semSchema] }).success).toBe(
      false,
    );
  });
});

describe('experience presentation in the list', () => {
  it('requires the presentation, so the host panel knows whether to offer the Display pairing', () => {
    const without = {
      key: 'vuoo.sample',
      name: 'Sample',
      locales: ['en-GB'],
      configurationSchema: {},
    };
    expect(experienceListResponseSchema.safeParse({ experiences: [without] }).success).toBe(false);
  });
});

describe('Display pairing contracts (ADR-0008)', () => {
  it('accepts the code as the host sees it, in any case, with spaces or a hyphen', () => {
    for (const typed of ['ABC234', ' abc234 ', 'abc 234', 'ABC-234']) {
      expect(displayPairRequestSchema.parse({ code: typed })).toEqual({ code: 'ABC234' });
    }
  });

  it.each([
    ['ambiguous character (O)', { code: 'ABCO34' }],
    ['too short', { code: 'ABC23' }],
    ['too long', { code: 'ABC2345' }],
    ['not a string', { code: 234567 }],
    ['no code', {}],
    ['extra field', { code: 'ABC234', roomId: '019a5b3e-7c1d-7a00-8000-000000000001' }],
  ])('rejects %s', (_case, body) => {
    expect(displayPairRequestSchema.safeParse(body).success).toBe(false);
  });

  it('issues a code of the public alphabet with an expiry, and nothing else', () => {
    const valid = { code: 'ABC234', expiresAt: '2026-11-28T10:05:00.000Z' };
    expect(displayPairingCodeResponseSchema.safeParse(valid).success).toBe(true);
    expect(displayPairingCodeResponseSchema.safeParse({ ...valid, code: 'abc234' }).success).toBe(
      false,
    );
    expect(displayPairingCodeResponseSchema.safeParse({ ...valid, roomId: 'x' }).success).toBe(
      false,
    );
  });

  it('answers the exchange with the credential only', () => {
    expect(displayPairResponseSchema.safeParse({ credential: 'x'.repeat(43) }).success).toBe(true);
    expect(displayPairResponseSchema.safeParse({ credential: 'short' }).success).toBe(false);
  });

  it('no longer carries a Display credential in the open and restart response', () => {
    const parsed = roomSessionStartedResponseSchema.parse({
      room,
      session: {
        id: '019a5b3e-7c1d-7a00-8000-000000000002',
        sequenceNumber: 1,
        status: 'ACTIVE',
        openedAt: '2026-11-28T10:00:00.000Z',
      },
      display: { credential: 'x'.repeat(43) },
    });
    expect(parsed).not.toHaveProperty('display');
  });
});
