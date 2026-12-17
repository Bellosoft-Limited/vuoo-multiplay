import { experienceListResponseSchema } from '@vuoo/contracts';
import { PUBLIC_CODE_PATTERN } from '@vuoo/domain';
import { createExperienceRegistry } from '@vuoo/experience-sdk';
import { typeshotExperience } from '@vuoo/typeshot';
import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app.js';
import { createRoomCreation } from '../application/room-creation.js';
import {
  inMemoryRooms,
  inMemoryUserAuth,
  sequentialId,
  testAppDependencies,
} from '../application/test-support.js';
import { defineSampleExperience } from '../application/test-support-experiences.js';
import { generatePublicCode } from '../security/public-code.js';
import { ADMIN_SESSION_COOKIE } from './session-cookie.js';

const PASSWORD = 'strong-password-123';
/** TypeShot plays only in pt-BR (its word repertoire), so its rooms are created in that locale. */
const TYPESHOT = { experienceKey: 'vuoo.typeshot', locale: 'pt-BR' } as const;
/** TypeShot next to a fixture in both locales, which shows the default room locale (ADR-0011). */
const experiences = createExperienceRegistry([typeshotExperience, defineSampleExperience()]);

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

beforeEach(async () => {
  const { userSessions, localSignIn } = inMemoryUserAuth();
  for (const email of ['a@exemplo.com', 'b@exemplo.com']) {
    await localSignIn.createUser({
      email,
      displayName: email,
      password: PASSWORD,
      isOperator: true,
    });
  }
  const rooms = inMemoryRooms();
  app = buildApp(
    testAppDependencies({
      userSessions,
      localSignIn,
      rooms: rooms.rooms,
      roomLifecycle: rooms.roomLifecycle,
      roomCreation: createRoomCreation({
        repository: rooms.repository,
        experiences,
        generateId: sequentialId,
        generatePublicCode,
        now: () => new Date(),
      }),
      experiences,
    }),
  );
  cookieA = await adminCookie('a@exemplo.com');
  cookieB = await adminCookie('b@exemplo.com');
});

const createRoom = (payload: unknown, cookie = cookieA) =>
  app.inject({
    method: 'POST',
    url: '/api/v1/admin/rooms',
    payload: payload as object,
    cookies: { [ADMIN_SESSION_COOKIE]: cookie },
  });

const listRooms = async (cookie: string) =>
  (
    await app.inject({
      method: 'GET',
      url: '/api/v1/admin/rooms',
      cookies: { [ADMIN_SESSION_COOKIE]: cookie },
    })
  ).json<{ rooms: { id: string }[] }>().rooms;

describe('GET /api/v1/admin/experiences', () => {
  it('lists the registered experiences', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/experiences',
      cookies: { [ADMIN_SESSION_COOKIE]: cookieA },
    });
    expect(response.statusCode).toBe(200);
    expect(experienceListResponseSchema.parse(response.json())).toMatchObject({
      experiences: [
        {
          key: 'vuoo.typeshot',
          name: 'TypeShot',
          // Catalog keys, never text: the form shows them in its UI locale.
          titleKey: 'typeshot.catalog.title',
          descriptionKey: 'typeshot.catalog.description',
          // The Admin offers only the locales the experience supports (ADR-0011): TypeShot has only a pt-BR repertoire.
          locales: ['pt-BR'],
          // A participant limit is asked only of a game without a fixed number of players.
          players: { min: 1, max: 100 },
          // Admin creation form (ADR-0009).
          configurationSchema: {
            type: 'object',
            properties: {
              wordsPerGame: { type: 'integer', default: 20 },
              lateToleranceMs: { type: 'integer', default: 3000 },
            },
          },
        },
        { key: 'vuoo.sample', name: 'Sample', locales: ['en-GB', 'pt-BR'] },
      ],
    });
  });
});

describe('POST /api/v1/admin/rooms', () => {
  it('creates DRAFT room with random public code, visible only to the creator', async () => {
    const response = await createRoom({ name: ' Expo activation ', ...TYPESHOT });

    expect(response.statusCode).toBe(201);
    const room = response.json<{ id: string; publicCode: string }>();
    expect(room).toMatchObject({
      name: 'Expo activation',
      status: 'DRAFT',
      experienceKey: 'vuoo.typeshot',
      maxParticipants: 100,
    });
    expect(room.publicCode).toMatch(PUBLIC_CODE_PATTERN);
    expect((await listRooms(cookieA)).map((r) => r.id)).toEqual([room.id]);
    expect(await listRooms(cookieB)).toEqual([]);
  });

  it('stores the chosen room locale and returns it; without one the room is en-GB (ADR-0011)', async () => {
    const chosen = await createRoom({
      name: 'Room',
      experienceKey: 'vuoo.sample',
      locale: 'pt-BR',
    });
    expect(chosen.statusCode).toBe(201);
    expect(chosen.json()).toMatchObject({ locale: 'pt-BR' });
    const fallback = await createRoom({ name: 'Room', experienceKey: 'vuoo.sample' });
    expect(fallback.statusCode).toBe(201);
    expect(fallback.json()).toMatchObject({ locale: 'en-GB' });
    const listed = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/rooms',
      cookies: { [ADMIN_SESSION_COOKIE]: cookieA },
    });
    expect(
      listed
        .json<{ rooms: { locale: string }[] }>()
        .rooms.map((r) => r.locale)
        .sort(),
    ).toEqual(['en-GB', 'pt-BR']);
  });

  it('refuses a locale the experience does not support with 400 LOCALE_NOT_SUPPORTED', async () => {
    const response = await createRoom({ name: 'Room', ...TYPESHOT, locale: 'en-GB' });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'LOCALE_NOT_SUPPORTED' });
    expect(await listRooms(cookieA)).toEqual([]);
  });

  it('the created room opens normally (flow →)', async () => {
    const room = (await createRoom({ name: 'Room', ...TYPESHOT })).json<{
      id: string;
    }>();
    const opened = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/rooms/${room.id}/open`,
      cookies: { [ADMIN_SESSION_COOKIE]: cookieA },
    });
    expect(opened.statusCode).toBe(200);
    expect(opened.json()).toMatchObject({ room: { status: 'OPEN' } });
  });

  it('invalid configuration for the experience responds 400 INVALID_CONFIGURATION (ADR-0006)', async () => {
    const response = await createRoom({
      name: 'Room',
      ...TYPESHOT,
      experienceConfig: { wordsPerGame: 0 },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      code: 'INVALID_CONFIGURATION',
      message: 'The experience configuration is invalid',
    });
    expect(await listRooms(cookieA)).toEqual([]);
  });

  it.each([
    ['nonexistent experience', { name: 'Room', experienceKey: 'vuoo.nonexistent' }],
    ['no name', { name: '  ', ...TYPESHOT }],
    ['long name', { name: 'x'.repeat(101), ...TYPESHOT }],
    ['limit above 100', { name: 'Room', ...TYPESHOT, maxParticipants: 101 }],
    ['zero limit', { name: 'Room', ...TYPESHOT, maxParticipants: 0 }],
    ['config not an object', { name: 'Room', ...TYPESHOT, experienceConfig: [1] }],
    ['owner in the body', { name: 'Room', ...TYPESHOT, createdBy: 'other' }],
    ['code in the body', { name: 'Room', ...TYPESHOT, publicCode: 'AAAAAA' }],
    ['unsupported locale', { name: 'Room', ...TYPESHOT, locale: 'fr-FR' }],
    ['lowercase locale', { name: 'Room', ...TYPESHOT, locale: 'pt-br' }],
  ])('refuses %s with 400 INVALID_MESSAGE', async (_caso, payload) => {
    const response = await createRoom(payload);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'INVALID_MESSAGE' });
    expect(await listRooms(cookieA)).toEqual([]);
  });

  it('with Origin from another site responds 403 without creating', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/rooms',
      payload: { name: 'Room', ...TYPESHOT },
      headers: { origin: 'https://atacante.exemplo' },
      cookies: { [ADMIN_SESSION_COOKIE]: cookieA },
    });
    expect(response.statusCode).toBe(403);
    expect(await listRooms(cookieA)).toEqual([]);
  });
});

const patchRoom = (roomId: string, payload: unknown, cookie = cookieA) =>
  app.inject({
    method: 'PATCH',
    url: `/api/v1/admin/rooms/${roomId}`,
    payload: payload as object,
    cookies: { [ADMIN_SESSION_COOKIE]: cookie },
  });

const archiveRoom = (roomId: string, cookie = cookieA) =>
  app.inject({
    method: 'POST',
    url: `/api/v1/admin/rooms/${roomId}/archive`,
    cookies: { [ADMIN_SESSION_COOKIE]: cookie },
  });

describe('room visibility (ADR-0006)', () => {
  const body = { name: 'Room', ...TYPESHOT };

  it('creates a private room unless the host chooses otherwise', async () => {
    expect((await createRoom(body)).json()).toMatchObject({ visibility: 'private' });
    expect((await createRoom({ ...body, visibility: 'public' })).json()).toMatchObject({
      visibility: 'public',
    });
  });

  it.each([['secret'], ['PUBLIC'], [true], [null]])('refuses visibility %j', async (visibility) => {
    const response = await createRoom({ ...body, visibility });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'INVALID_MESSAGE' });
  });

  it('lets the owner change it and returns the updated room', async () => {
    const room = (await createRoom(body)).json<{ id: string }>();
    const made = await patchRoom(room.id, { visibility: 'public' });
    expect(made.statusCode).toBe(200);
    expect(made.json()).toMatchObject({ id: room.id, visibility: 'public', name: 'Room' });
    expect((await patchRoom(room.id, { visibility: 'private' })).json()).toMatchObject({
      visibility: 'private',
    });
  });

  it('keeps the other fields of the room untouched', async () => {
    const room = (await createRoom({ ...body, maxParticipants: 12, locale: 'pt-BR' })).json<{
      id: string;
    }>();
    const changed = (await patchRoom(room.id, { visibility: 'public' })).json<unknown>();
    expect(changed).toMatchObject({ maxParticipants: 12, locale: 'pt-BR', status: 'DRAFT' });
  });

  it('answers 404 for another user room and leaves it unchanged (ADR-0003)', async () => {
    const room = (await createRoom(body)).json<{ id: string }>();
    const response = await patchRoom(room.id, { visibility: 'public' }, cookieB);
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: 'ROOM_NOT_FOUND' });
    const [stored] = await listRooms(cookieA);
    expect(stored).toMatchObject({ id: room.id, visibility: 'private' });
  });

  it('answers 404 for a malformed or unknown id', async () => {
    expect((await patchRoom('nope', { visibility: 'public' })).statusCode).toBe(404);
    expect(
      (await patchRoom('019a0000-0000-7000-8000-00000000ffff', { visibility: 'public' }))
        .statusCode,
    ).toBe(404);
  });

  it('refuses an archived room with 409 INVALID_STATE_TRANSITION', async () => {
    const room = (await createRoom({ ...body, visibility: 'public' })).json<{ id: string }>();
    await archiveRoom(room.id);
    const response = await patchRoom(room.id, { visibility: 'private' });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
  });

  it.each([
    ['no field', {}],
    ['another field', { visibility: 'public', name: 'Renamed' }],
    ['only another field', { name: 'Renamed' }],
    ['owner in the body', { visibility: 'public', createdBy: 'other' }],
    ['unknown value', { visibility: 'unlisted' }],
  ])('refuses %s with 400 INVALID_MESSAGE', async (_case, payload) => {
    const room = (await createRoom(body)).json<{ id: string }>();
    const response = await patchRoom(room.id, payload);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'INVALID_MESSAGE' });
  });

  it('requires a session and a same-site origin', async () => {
    const room = (await createRoom(body)).json<{ id: string }>();
    const anonymous = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/rooms/${room.id}`,
      payload: { visibility: 'public' },
    });
    expect(anonymous.statusCode).toBe(401);
    const foreign = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/rooms/${room.id}`,
      payload: { visibility: 'public' },
      headers: { origin: 'https://atacante.exemplo' },
      cookies: { [ADMIN_SESSION_COOKIE]: cookieA },
    });
    expect(foreign.statusCode).toBe(403);
  });
});

describe('room creation limits (ADR-0006)', () => {
  const body = { name: 'Room', ...TYPESHOT };

  it('refuses the 4th open room with 409 OPEN_ROOM_LIMIT_REACHED and accepts it after archiving one', async () => {
    const created: string[] = [];
    for (let i = 0; i < 3; i++) {
      const response = await createRoom(body);
      expect(response.statusCode).toBe(201);
      created.push(response.json<{ id: string }>().id);
    }
    const refused = await createRoom(body);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toEqual({
      code: 'OPEN_ROOM_LIMIT_REACHED',
      message: 'The limit of open rooms was reached',
    });
    expect(await listRooms(cookieA)).toHaveLength(3);

    await archiveRoom(created[0] as string);
    expect((await createRoom(body)).statusCode).toBe(201);
  });

  it('counts per user: another user is not affected', async () => {
    for (let i = 0; i < 3; i++) await createRoom(body);
    expect((await createRoom(body)).statusCode).toBe(409);
    expect((await createRoom(body, cookieB)).statusCode).toBe(201);
  });

  it('refuses the 11th creation of the hour with 429 and Retry-After, archived rooms included', async () => {
    for (let i = 0; i < 10; i++) {
      const response = await createRoom(body);
      expect(response.statusCode, `creation ${String(i + 1)}`).toBe(201);
      await archiveRoom(response.json<{ id: string }>().id);
    }
    const refused = await createRoom(body);
    expect(refused.statusCode).toBe(429);
    expect(refused.json()).toEqual({
      code: 'ROOM_CREATION_LIMIT_REACHED',
      message: 'Too many rooms were created recently',
    });
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(3500);
    expect(Number(refused.headers['retry-after'])).toBeLessThanOrEqual(3600);
  });
});
