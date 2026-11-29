import type { RoomId } from '@vuoo/domain';
import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app.js';
import {
  TEST_ADMIN_ORIGIN,
  TEST_CONTROLLER_URL,
  inMemoryRooms,
  inMemoryUserAuth,
  pairDisplay,
  testAppDependencies,
} from '../application/test-support.js';
import { newRoom } from '../application/test-support-rooms.js';
import { ADMIN_SESSION_COOKIE } from './session-cookie.js';

const PASSWORD = 'strong-password-123';
const ROOM_A = '019a0000-0000-7000-8000-00000000a001' as RoomId;
const ROOM_B = '019a0000-0000-7000-8000-00000000b001' as RoomId;

let app: FastifyInstance;
let rooms: ReturnType<typeof inMemoryRooms>;
let cookieA: string;
let cookieB: string;

async function adminCookie(email: string): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/admin/auth/login',
    payload: { email, password: PASSWORD },
  });
  const match = new RegExp(`${ADMIN_SESSION_COOKIE}=([^;]+)`).exec(
    String(response.headers['set-cookie']),
  );
  if (!match?.[1]) throw new Error(`login failed for ${email}`);
  return match[1];
}

beforeEach(async () => {
  const { userSessions, localSignIn } = inMemoryUserAuth();
  const a = await localSignIn.createUser({
    email: 'a@exemplo.com',
    displayName: 'A',
    password: PASSWORD,
    isOperator: true,
  });
  const b = await localSignIn.createUser({
    email: 'b@exemplo.com',
    displayName: 'B',
    password: PASSWORD,
    isOperator: false,
  });
  if (!a.ok || !b.ok) throw new Error('failed to create users');

  rooms = inMemoryRooms();
  await rooms.repository.insertRoom(newRoom({ id: ROOM_A, createdBy: a.id, publicCode: 'AAA234' }));
  await rooms.repository.insertRoom(newRoom({ id: ROOM_B, createdBy: b.id, publicCode: 'BBB234' }));

  app = buildApp(
    testAppDependencies({
      userSessions,
      localSignIn,
      rooms: rooms.rooms,
      roomLifecycle: rooms.roomLifecycle,
      displayPairing: rooms.displayPairing,
    }),
  );
  cookieA = await adminCookie('a@exemplo.com');
  cookieB = await adminCookie('b@exemplo.com');
});

function post(path: string, cookie: string, headers: Record<string, string> = {}) {
  return app.inject({
    method: 'POST',
    url: `/api/v1/admin/rooms/${path}`,
    cookies: { [ADMIN_SESSION_COOKIE]: cookie },
    headers,
  });
}

describe('POST /api/v1/admin/rooms/:roomId/open', () => {
  it('opens the room and returns the session, with no Display credential: the screen is paired by code (ADR-0008)', async () => {
    const response = await post(`${ROOM_A}/open`, cookieA);

    expect(response.statusCode).toBe(200);
    const body = response.json<{
      room: { status: string };
      session: { sequenceNumber: number; status: string };
    }>();
    expect(body.room.status).toBe('OPEN');
    expect(body.session).toMatchObject({ sequenceNumber: 1, status: 'ACTIVE' });
    expect(body).not.toHaveProperty('display');
    expect(rooms.store.displayCredentials.size).toBe(0);
  });

  it('room of another administrator responds 404 and does not open', async () => {
    const response = await post(`${ROOM_A}/open`, cookieB);
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ code: 'ROOM_NOT_FOUND', message: 'The room was not found' });
    expect(rooms.repository.rooms.get(ROOM_A)?.status).toBe('DRAFT');
  });

  it('id malformado responde 404', async () => {
    expect((await post('nao-e-uuid/open', cookieA)).statusCode).toBe(404);
  });

  it('invalid transition responds 409 INVALID_STATE_TRANSITION', async () => {
    await post(`${ROOM_A}/open`, cookieA);
    const response = await post(`${ROOM_A}/open`, cookieA);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
  });
});

describe('ending, restarting and archiving', () => {
  it('ends the room; the Display credential stops being valid', async () => {
    await post(`${ROOM_A}/open`, cookieA);
    const owner = rooms.repository.rooms.get(ROOM_A)?.createdBy;
    if (!owner) throw new Error('room without owner');
    await pairDisplay(rooms.displayPairing, owner, ROOM_A);
    const response = await post(`${ROOM_A}/close`, cookieA);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ room: { id: ROOM_A, status: 'CLOSED' } });
    expect(response.body).not.toContain('credential');
    const stored = [...rooms.store.displayCredentials.values()];
    expect(stored).toHaveLength(1);
    expect(stored[0]?.revokedAt).not.toBeNull();
  });

  it('restarts with the next session', async () => {
    await post(`${ROOM_A}/open`, cookieA);
    const response = await post(`${ROOM_A}/restart`, cookieA);
    expect(response.statusCode).toBe(200);
    expect(response.json()).not.toHaveProperty('display');
    expect(response.json()).toMatchObject({
      room: { status: 'OPEN' },
      session: { sequenceNumber: 2, status: 'ACTIVE' },
    });
  });

  it('archives a draft room and stops exposing its public code, which becomes free (ADR-0006)', async () => {
    const response = await post(`${ROOM_A}/archive`, cookieA);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ room: { status: 'ARCHIVED', publicCode: null } });

    const listed = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/rooms',
      cookies: { [ADMIN_SESSION_COOKIE]: cookieA },
    });
    expect(listed.body).not.toContain('AAA234');
  });

  it('has no route that hands out a Display credential any more (the paste flow is gone)', async () => {
    await post(`${ROOM_A}/open`, cookieA);
    const response = await post(`${ROOM_A}/display-credential`, cookieA);
    expect(response.statusCode).toBe(404);
    expect(rooms.store.displayCredentials.size).toBe(0);
  });

  it.each(['close', 'restart', 'archive'])(
    '%s in the room of another administrator responds 404',
    async (action) => {
      await post(`${ROOM_A}/open`, cookieA);
      const response = await post(`${ROOM_A}/${action}`, cookieB);
      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject({ code: 'ROOM_NOT_FOUND' });
      expect(rooms.repository.rooms.get(ROOM_A)?.status).toBe('OPEN');
    },
  );
});

describe('GET /api/v1/admin/rooms/:roomId/join-link', () => {
  it('returns the public URL with the room code and no credential', async () => {
    await post(`${ROOM_A}/open`, cookieA);
    const response = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/rooms/${ROOM_A}/join-link`,
      cookies: { [ADMIN_SESSION_COOKIE]: cookieA },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      publicCode: 'AAA234',
      joinUrl: `${TEST_CONTROLLER_URL}/?code=AAA234`,
    });
    expect(response.body).not.toContain(cookieA);
  });

  it('room of another administrator responds 404', async () => {
    const response = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/rooms/${ROOM_A}/join-link`,
      cookies: { [ADMIN_SESSION_COOKIE]: cookieB },
    });
    expect(response.statusCode).toBe(404);
  });

  it('archived room responds 409 ROOM_NOT_OPEN: the code may already belong to another room', async () => {
    await post(`${ROOM_A}/archive`, cookieA);
    const response = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/rooms/${ROOM_A}/join-link`,
      cookies: { [ADMIN_SESSION_COOKIE]: cookieA },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: 'ROOM_NOT_OPEN' });
    expect(response.body).not.toContain('AAA234');
  });
});

describe('origin check in state-changing operations', () => {
  it.each([
    ['Origin from another site', { origin: 'https://attacker.exemplo' }],
    ['Origin nula (iframe sandbox, redirecionamento)', { origin: 'null' }],
    ['sibling subdomain', { origin: 'http://other.localhost:5173', 'sec-fetch-site': 'same-site' }],
    ['cross-site without Origin', { 'sec-fetch-site': 'cross-site' }],
    ['same host on another port', { origin: 'http://localhost:9999' }],
  ])('refuses with 403 FORBIDDEN: %s', async (_caso, headers) => {
    const response = await post(`${ROOM_A}/open`, cookieA, headers);
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({
      code: 'FORBIDDEN',
      message: 'This action is not allowed for this client',
    });
    expect(rooms.repository.rooms.get(ROOM_A)?.status).toBe('DRAFT');
  });

  it.each([
    ['app Admin configurado', { origin: TEST_ADMIN_ORIGIN, 'sec-fetch-site': 'same-site' }],
    ['same origin as the server', { origin: 'http://localhost:80', host: 'localhost:80' }],
    ['Sec-Fetch-Site same-origin', { 'sec-fetch-site': 'same-origin' }],
    ['client without browser (no Origin nor Sec-Fetch-Site)', {}],
  ])('aceita: %s', async (_caso, headers) => {
    expect((await post(`${ROOM_A}/open`, cookieA, headers)).statusCode).toBe(200);
  });

  it('origin is checked before the session: without cookie and with a foreign Origin responds 403', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/rooms/${ROOM_A}/open`,
      headers: { origin: 'https://atacante.exemplo' },
    });
    expect(response.statusCode).toBe(403);
  });

  it('GET does not depend on the origin', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/rooms',
      headers: { origin: 'https://atacante.exemplo' },
      cookies: { [ADMIN_SESSION_COOKIE]: cookieA },
    });
    expect(response.statusCode).toBe(200);
  });

  it.each(['login', 'logout'])('%s with Origin from another site responds 403', async (route) => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/auth/${route}`,
      headers: { origin: 'https://atacante.exemplo' },
      payload: { email: 'a@exemplo.com', password: PASSWORD },
    });
    expect(response.statusCode).toBe(403);
  });
});
