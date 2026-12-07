import { describe, expect, it } from 'vitest';

import { ApiError, createAdminApi, describeApiError } from './api.js';
import { createAdminTranslator } from './i18n.js';

// Typed fetch wrapper of the admin API (docs/stack.md §10.2).

const ROOM = {
  id: '019a5b3e-7c1d-7a00-8000-000000000001',
  publicCode: 'ABC234',
  name: 'Activation',
  status: 'OPEN',
  experienceKey: 'vuoo.typeshot',
  locale: 'pt-BR',
  maxParticipants: 100,
  visibility: 'private',
  createdAt: '2026-11-06T10:00:00.000Z',
};

interface Call {
  url: string;
  init: RequestInit | undefined;
}

function fakeFetch(status: number, body?: unknown) {
  const calls: Call[] = [];
  const fetchImpl = (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
  return { calls, api: createAdminApi(fetchImpl) };
}

describe('createAdminApi', () => {
  it('lists rooms from the same origin, with the cookie and without cache', async () => {
    const { calls, api } = fakeFetch(200, { rooms: [ROOM] });
    await expect(api.listRooms()).resolves.toEqual([ROOM]);
    expect(calls[0]?.url).toBe('/api/v1/admin/rooms');
    expect(calls[0]?.init).toMatchObject({
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    });
  });

  it('creates a room with a JSON body', async () => {
    const { calls, api } = fakeFetch(201, ROOM);
    const input = {
      name: 'Activation',
      experienceKey: 'vuoo.typeshot',
      experienceConfig: { wordsPerGame: 10 },
      locale: 'pt-BR' as const,
      maxParticipants: 50,
      visibility: 'private' as const,
    };
    await expect(api.createRoom(input)).resolves.toEqual(ROOM);
    expect(calls[0]?.url).toBe('/api/v1/admin/rooms');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(calls[0]?.init?.body as string)).toEqual(input);
    expect(calls[0]?.init?.headers).toEqual({ 'content-type': 'application/json' });
  });

  it('opening returns the session and no Display credential; closing returns neither', async () => {
    const opened = fakeFetch(200, {
      room: ROOM,
      session: {
        id: '019a5b3e-7c1d-7a00-8000-000000000002',
        sequenceNumber: 1,
        status: 'ACTIVE',
        openedAt: '2026-11-06T10:00:00.000Z',
      },
      display: { credential: 'd'.repeat(43) },
    });
    const result = await opened.api.runRoomAction(ROOM.id, 'open');
    expect(opened.calls[0]?.url).toBe(`/api/v1/admin/rooms/${ROOM.id}/open`);
    expect('session' in result && result.session.sequenceNumber).toBe(1);
    // The Display is paired with a code (ADR-0008): a credential in this response would be dropped.
    expect(result).not.toHaveProperty('display');

    const closed = fakeFetch(200, { room: { ...ROOM, status: 'CLOSED' } });
    const closeResult = await closed.api.runRoomAction(ROOM.id, 'close');
    expect(closeResult).not.toHaveProperty('session');
  });

  it('asks for a pairing code of the room, without a body, and returns code and expiry', async () => {
    const { calls, api } = fakeFetch(200, {
      code: 'ABC234',
      expiresAt: '2026-11-28T10:05:00.000Z',
    });
    await expect(api.issuePairingCode(ROOM.id)).resolves.toEqual({
      code: 'ABC234',
      expiresAt: '2026-11-28T10:05:00.000Z',
    });
    expect(calls[0]?.url).toBe(`/api/v1/admin/rooms/${ROOM.id}/pairing-code`);
    expect(calls[0]?.init).toMatchObject({ method: 'POST', cache: 'no-store' });
    expect(calls[0]?.init?.body).toBeUndefined();
  });

  it('a pairing code response with an invalid code is refused', async () => {
    const { api } = fakeFetch(200, { code: 'abc', expiresAt: '2026-11-28T10:05:00.000Z' });
    await expect(api.issuePairingCode(ROOM.id)).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  });

  it('a game without a screen is reported with its own error code', async () => {
    const { api } = fakeFetch(409, { code: 'DISPLAY_NOT_USED', message: 'x' });
    await expect(api.issuePairingCode(ROOM.id)).rejects.toMatchObject({
      status: 409,
      code: 'DISPLAY_NOT_USED',
    });
  });

  it('requests the realtime credential and returns only the token, without response cache', async () => {
    const { calls, api } = fakeFetch(200, {
      credential: 'c'.repeat(43),
      expiresAt: '2026-11-06T10:01:00.000Z',
    });
    await expect(api.issueRealtimeCredential(ROOM.id)).resolves.toBe('c'.repeat(43));
    expect(calls[0]?.url).toBe(`/api/v1/admin/rooms/${ROOM.id}/realtime-credential`);
    expect(calls[0]?.init).toMatchObject({ method: 'POST', cache: 'no-store' });
  });

  it('starts and stops the experience through the lifecycle routes, without a body', async () => {
    const { calls, api } = fakeFetch(200, {
      experience: { key: 'vuoo.typeshot', status: 'RUNNING' },
    });
    await expect(api.controlExperience(ROOM.id, 'start')).resolves.toEqual({
      experience: { key: 'vuoo.typeshot', status: 'RUNNING' },
    });
    expect(calls[0]?.url).toBe(`/api/v1/admin/rooms/${ROOM.id}/experience/start`);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.body).toBeUndefined();
    await api.controlExperience(ROOM.id, 'stop');
    expect(calls[1]?.url).toBe(`/api/v1/admin/rooms/${ROOM.id}/experience/stop`);
  });

  it('encodes the room id in the path', async () => {
    const { calls, api } = fakeFetch(404, { code: 'ROOM_NOT_FOUND', message: 'x' });
    await expect(api.getRoom('../auth/session')).rejects.toThrow(ApiError);
    expect(calls[0]?.url).toBe('/api/v1/admin/rooms/..%2Fauth%2Fsession');
  });

  it('turns the error body into an ApiError with the server code', async () => {
    const { api } = fakeFetch(409, { code: 'INVALID_STATE_TRANSITION', message: 'x' });
    await expect(api.runRoomAction(ROOM.id, 'close')).rejects.toMatchObject({
      status: 409,
      code: 'INVALID_STATE_TRANSITION',
    });
  });

  it('an error without a recognisable body becomes INTERNAL_ERROR', async () => {
    const { api } = fakeFetch(502, { erro: 'proxy' });
    await expect(api.listRooms()).rejects.toMatchObject({ status: 502, code: 'INTERNAL_ERROR' });
  });

  it('a response outside the contract is rejected', async () => {
    const { api } = fakeFetch(200, { rooms: [{ ...ROOM, status: 'PAUSED' }] });
    await expect(api.listRooms()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('falha de rede vira NETWORK_ERROR', async () => {
    const api = createAdminApi(() => Promise.reject(new TypeError('offline')));
    await expect(api.getSession()).rejects.toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
  });
});

describe('describeApiError', () => {
  const pt = createAdminTranslator('pt-BR');
  const en = createAdminTranslator('en-GB');

  it('translates known codes per locale', () => {
    const error = new ApiError(401, 'UNAUTHENTICATED');
    expect(describeApiError(error, pt)).not.toBe(describeApiError(error, en));
    expect(describeApiError(error, pt)).not.toContain('admin.error.');
    expect(describeApiError(error, en)).toBe('Your session has ended. Sign in again.');
  });

  it('says a refused host action does not apply now, not that the network failed', () => {
    const error = new ApiError(0, 'COMMAND_NOT_ALLOWED');
    expect(describeApiError(error, en)).toBe(
      'The game cannot do that right now. Check the room and try again later.',
    );
    expect(describeApiError(error, en)).not.toBe(
      describeApiError(new ApiError(0, 'NETWORK_ERROR'), en),
    );
  });

  it('does not expose details of unknown errors', () => {
    expect(describeApiError(new Error('internal stack'), pt)).not.toContain('internal stack');
    expect(describeApiError(new Error('internal stack'), en)).toBe(
      'Something went wrong. Try again.',
    );
  });

  it('has a message for every error code the Admin can receive', () => {
    for (const code of [
      'NETWORK_ERROR',
      'ROOM_NOT_FOUND',
      'LOCALE_NOT_SUPPORTED',
      'INVALID_RESPONSE',
    ] as const) {
      for (const t of [pt, en]) {
        expect(describeApiError(new ApiError(400, code), t), `${t.locale} ${code}`).not.toContain(
          'admin.error.',
        );
      }
    }
  });
});
