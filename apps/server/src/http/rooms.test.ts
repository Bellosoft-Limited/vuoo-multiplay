import type { RoomId } from '@vuoo/domain';
import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app.js';
import { createRoomQueries } from '../application/rooms.js';
import { inMemoryUserAuth, testAppDependencies } from '../application/test-support.js';
import { InMemoryRoomRepository, newRoom } from '../application/test-support-rooms.js';
import { ADMIN_SESSION_COOKIE } from './session-cookie.js';

const PASSWORD = 'strong-password-123';
const ROOM_A = '019a0000-0000-7000-8000-00000000a001' as RoomId;
const ROOM_A_OLDER = '019a0000-0000-7000-8000-00000000a002' as RoomId;
const ROOM_B = '019a0000-0000-7000-8000-00000000b001' as RoomId;
const MISSING = '019a0000-0000-7000-8000-00000000ffff';

let app: FastifyInstance;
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

const get = (url: string, token: string) =>
  app.inject({ method: 'GET', url, cookies: { [ADMIN_SESSION_COOKIE]: token } });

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

  const rooms = new InMemoryRoomRepository();
  await rooms.insertRoom(
    newRoom({ id: ROOM_A, createdBy: a.id, publicCode: 'AAA234', name: 'Room A' }),
  );
  await rooms.insertRoom(
    newRoom({
      id: ROOM_A_OLDER,
      createdBy: a.id,
      publicCode: 'AAA235',
      name: 'Old room A',
      createdAt: new Date('2026-11-01T10:00:00Z'),
    }),
  );
  await rooms.insertRoom(
    newRoom({
      id: ROOM_B,
      createdBy: b.id,
      publicCode: 'BBB234',
      name: 'Room B',
    }),
  );

  app = buildApp(
    testAppDependencies({ userSessions, localSignIn, rooms: createRoomQueries(rooms) }),
  );
  cookieA = await adminCookie('a@exemplo.com');
  cookieB = await adminCookie('b@exemplo.com');
});

describe('GET /api/v1/admin/rooms', () => {
  it('lists only the rooms of the authenticated administrator, most recent first', async () => {
    const response = await get('/api/v1/admin/rooms', cookieA);
    expect(response.statusCode).toBe(200);
    const body = response.json<{ rooms: { id: string; publicCode: string }[] }>();
    expect(body.rooms.map((room) => room.id)).toEqual([ROOM_A, ROOM_A_OLDER]);
    expect(body.rooms[0]).toEqual({
      id: ROOM_A,
      publicCode: 'AAA234',
      name: 'Room A',
      status: 'DRAFT',
      experienceKey: 'vuoo.sample',
      locale: 'en-GB',
      maxParticipants: 100,
      visibility: 'private',
      createdAt: '2026-11-06T10:00:00.000Z',
    });
  });

  it('does not show rooms of another administrator', async () => {
    const body = (await get('/api/v1/admin/rooms', cookieB)).json<{ rooms: { id: string }[] }>();
    expect(body.rooms.map((room) => room.id)).toEqual([ROOM_B]);
  });
});

describe('GET /api/v1/admin/rooms/:roomId', () => {
  it('returns the room of the administrator itself', async () => {
    const response = await get(`/api/v1/admin/rooms/${ROOM_A}`, cookieA);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ id: ROOM_A, name: 'Room A' });
  });

  it('room of another administrator is indistinguishable from a nonexistent room (ADR-0003)', async () => {
    const otherAdmin = await get(`/api/v1/admin/rooms/${ROOM_A}`, cookieB);
    const missing = await get(`/api/v1/admin/rooms/${MISSING}`, cookieB);

    for (const response of [otherAdmin, missing]) {
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({
        code: 'ROOM_NOT_FOUND',
        message: 'The room was not found',
      });
    }
    expect(otherAdmin.body).toBe(missing.body);
  });

  it.each(['nao-e-uuid', '1', "' OR 1=1 --"])(
    'malformed id (%s) responds ROOM_NOT_FOUND, without 400 or 500',
    async (roomId) => {
      const response = await get(`/api/v1/admin/rooms/${encodeURIComponent(roomId)}`, cookieA);
      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject({ code: 'ROOM_NOT_FOUND' });
    },
  );

  it('identity comes only from the session: a query or header with another admin does not change the result', async () => {
    const response = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/rooms/${ROOM_A}?administratorId=${ROOM_B}&createdBy=${ROOM_B}`,
      headers: { 'x-administrator-id': 'qualquer' },
      cookies: { [ADMIN_SESSION_COOKIE]: cookieB },
    });
    expect(response.statusCode).toBe(404);
  });
});
