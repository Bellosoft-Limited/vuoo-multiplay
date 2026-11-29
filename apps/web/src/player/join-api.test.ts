import { describe, expect, it, vi } from 'vitest';

import { checkJoinInput, codeFromSearch, joinRoom, JOIN_PATH, JoinError } from './join-api.js';

// Joining by code and nickname (docs/realtime-protocol.md §6.1).

const ID = '7f1e2d3c-4b5a-4c6d-8e9f-0a1b2c3d4e5f';
const CREDENTIAL = 'credencial-do-participante-0123456789';
const INPUT = { publicCode: 'ABC234', nickname: 'Ana' };

function respond(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );
}

describe('joinRoom', () => {
  it('sends code and nickname by POST, without a cookie, and returns the credential from the body', async () => {
    const fetchImpl = respond(201, {
      participantId: ID,
      nickname: 'Ana 2',
      credential: CREDENTIAL,
    });
    const joined = await joinRoom(INPUT, fetchImpl);
    expect(joined).toEqual({ participantId: ID, nickname: 'Ana 2', credential: CREDENTIAL });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(JOIN_PATH);
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit', cache: 'no-store' });
    expect(JSON.parse(init?.body as string)).toEqual(INPUT);
  });

  it.each([
    [404, 'ROOM_NOT_FOUND'],
    [409, 'ROOM_NOT_OPEN'],
    [409, 'ROOM_FULL'],
    [429, 'RATE_LIMITED'],
    [400, 'INVALID_MESSAGE'],
  ])('erro %i do servidor vira JoinError %s', async (status, code) => {
    const fetchImpl = respond(status, { code, message: 'x' });
    await expect(joinRoom(INPUT, fetchImpl)).rejects.toMatchObject({
      name: 'JoinError',
      code,
    });
  });

  it('network failure, error without a body and a response outside the contract each have their own code', async () => {
    const offline = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    await expect(joinRoom(INPUT, offline)).rejects.toEqual(new JoinError('NETWORK_ERROR'));

    const broken = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response('<html>', { status: 502 })),
    );
    await expect(joinRoom(INPUT, broken)).rejects.toEqual(new JoinError('INTERNAL_ERROR'));

    await expect(joinRoom(INPUT, respond(201, { credential: 'x' }))).rejects.toEqual(
      new JoinError('INVALID_RESPONSE'),
    );
  });
});

describe('checkJoinInput', () => {
  it('accepts a lowercase code with spaces and a valid nickname', () => {
    expect(checkJoinInput({ publicCode: ' abc234 ', nickname: ' Ana ' })).toBeNull();
  });

  it('points to the invalid code before the nickname', () => {
    expect(checkJoinInput({ publicCode: 'ABC', nickname: 'A' })).toEqual({ field: 'publicCode' });
    expect(checkJoinInput({ publicCode: '', nickname: 'Ana' })).toEqual({ field: 'publicCode' });
    // Outside the code alphabet (no I, L, O, 0 or 1).
    expect(checkJoinInput({ publicCode: 'ABCI01', nickname: 'Ana' })).toEqual({
      field: 'publicCode',
    });
  });

  it('explains why the nickname was refused', () => {
    const nickname = (value: string) => checkJoinInput({ publicCode: 'ABC234', nickname: value });
    expect(nickname('A')).toEqual({ field: 'nickname', reason: 'TOO_SHORT' });
    expect(nickname('   ')).toEqual({ field: 'nickname', reason: 'TOO_SHORT' });
    expect(nickname('A'.repeat(21))).toEqual({ field: 'nickname', reason: 'TOO_LONG' });
    expect(nickname('Ana​Bia')).toEqual({ field: 'nickname', reason: 'INVALID_CHARACTERS' });
    expect(nickname('A'.repeat(300))).toEqual({ field: 'nickname', reason: 'OTHER' });
  });
});

describe('codeFromSearch', () => {
  it('reads the code from the QR Code and returns empty without it', () => {
    expect(codeFromSearch('?code=ABC234')).toBe('ABC234');
    expect(codeFromSearch('?code=%20abc234%20&x=1')).toBe('abc234');
    expect(codeFromSearch('')).toBe('');
    expect(codeFromSearch('?outro=1')).toBe('');
    expect(codeFromSearch(`?code=${'A'.repeat(100)}`)).toHaveLength(32);
  });
});
