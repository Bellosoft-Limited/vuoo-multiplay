import { describe, expect, it } from 'vitest';
import { participantJoinRequestSchema, participantJoinResponseSchema } from './participant-join.js';

describe('participantJoinRequestSchema', () => {
  it('normalizes code and nickname', () => {
    expect(
      participantJoinRequestSchema.parse({ publicCode: ' abc234 ', nickname: '  Ana   Lu ' }),
    ).toEqual({ publicCode: 'ABC234', nickname: 'Ana Lu' });
  });

  it.each([
    ['code with ambiguous character (O)', { publicCode: 'ABCO34', nickname: 'Ana' }],
    ['short code', { publicCode: 'ABC23', nickname: 'Ana' }],
    ['short nickname', { publicCode: 'ABC234', nickname: ' A ' }],
    ['long nickname', { publicCode: 'ABC234', nickname: 'A'.repeat(21) }],
    ['nickname with zero-width character', { publicCode: 'ABC234', nickname: 'An\u200Ba' }],
    ['nickname with bidi override', { publicCode: 'ABC234', nickname: 'Ana\u202E' }],
    ['no nickname', { publicCode: 'ABC234' }],
    [
      'participantId sent by the client',
      { publicCode: 'ABC234', nickname: 'Ana', participantId: 'x' },
    ],
    [
      'roomSessionId sent by the client',
      { publicCode: 'ABC234', nickname: 'Ana', roomSessionId: 'x' },
    ],
  ])('rejects %s', (_caso, body) => {
    expect(participantJoinRequestSchema.safeParse(body).success).toBe(false);
  });

  it('reports the reason for the nickname refusal', () => {
    const result = participantJoinRequestSchema.safeParse({ publicCode: 'ABC234', nickname: 'A' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({ path: ['nickname'], message: 'TOO_SHORT' });
  });
});

describe('participantJoinResponseSchema', () => {
  const valid = {
    participantId: '019a0000-0000-7000-8000-000000000001',
    nickname: 'Ana 2',
    credential: 'x'.repeat(43),
  };

  it('accepts the join response', () => {
    expect(participantJoinResponseSchema.parse(valid)).toEqual(valid);
  });

  it('carries the room locale, and a response stored without it still parses (additive)', () => {
    expect(participantJoinResponseSchema.parse({ ...valid, locale: 'pt-BR' }).locale).toBe('pt-BR');
    expect(participantJoinResponseSchema.parse(valid).locale).toBeUndefined();
    expect(participantJoinResponseSchema.safeParse({ ...valid, locale: 'fr-FR' }).success).toBe(
      false,
    );
  });

  it('requires a credential of the size accepted by connection.authenticate', () => {
    expect(participantJoinResponseSchema.safeParse({ ...valid, credential: 'curta' }).success).toBe(
      false,
    );
  });
});
