import type { RoomId } from '@vuoo/domain';
import { catalogExperiencesResponseSchema, catalogRoomsResponseSchema } from '@vuoo/contracts';
import { createExperienceRegistry } from '@vuoo/experience-sdk';
import { defineTypeshot } from '@vuoo/typeshot';
import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app.js';
import { createPublicCatalog } from '../application/public-catalog.js';
import {
  inMemoryRooms,
  inMemoryUserAuth,
  testAppDependencies,
} from '../application/test-support.js';
import { defineSampleExperience, SAMPLE_KEY } from '../application/test-support-experiences.js';
import { newRoom } from '../application/test-support-rooms.js';
import { ADMIN_SESSION_COOKIE } from './session-cookie.js';

const PASSWORD = 'strong-password-123';
const HIDDEN = SAMPLE_KEY;
/** TypeShot is listed; the fixture is a hidden experience, which only operators see (ADR-0006). */
const registry = createExperienceRegistry([
  defineSampleExperience({ catalog: { order: 900, visibility: 'hidden' } }),
  defineTypeshot(),
]);
const ROOM_PUBLIC = '019a0000-0000-7000-8000-00000000d001' as RoomId;
const ROOM_PRIVATE = '019a0000-0000-7000-8000-00000000d002' as RoomId;
const ROOM_HIDDEN = '019a0000-0000-7000-8000-00000000d003' as RoomId;

let app: FastifyInstance;
let operatorCookie: string;
let playerCookie: string;
let memory: ReturnType<typeof inMemoryRooms>;

async function signIn(email: string): Promise<string> {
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

async function build(options: { catalogRequestsPerMinute?: number } = {}) {
  const { userSessions, localSignIn } = inMemoryUserAuth();
  const operator = await localSignIn.createUser({
    email: 'operator@exemplo.com',
    displayName: 'Operator',
    password: PASSWORD,
    isOperator: true,
  });
  const player = await localSignIn.createUser({
    email: 'player@exemplo.com',
    displayName: 'Player',
    password: PASSWORD,
    isOperator: false,
  });
  if (!operator.ok || !player.ok) throw new Error('failed to create users');

  memory = inMemoryRooms();
  const rooms: [RoomId, string, string, 'public' | 'private'][] = [
    [ROOM_PUBLIC, 'vuoo.typeshot', 'TTT234', 'public'],
    [ROOM_PRIVATE, 'vuoo.typeshot', 'TTT235', 'private'],
    [ROOM_HIDDEN, HIDDEN, 'HHH234', 'public'],
  ];
  for (const [id, experienceKey, publicCode, visibility] of rooms) {
    await memory.repository.insertRoom(
      newRoom({
        id,
        createdBy: player.id,
        experienceKey,
        publicCode,
        visibility,
        name: `Room ${publicCode}`,
        locale: experienceKey === 'vuoo.typeshot' ? 'pt-BR' : 'en-GB',
      }),
    );
    await memory.roomLifecycle.open(player.id, id);
  }
  app = buildApp(
    testAppDependencies({
      userSessions,
      localSignIn,
      rooms: memory.rooms,
      roomLifecycle: memory.roomLifecycle,
      publicCatalog: createPublicCatalog({
        experiences: registry,
        rooms: memory.publicRooms,
        now: () => new Date(),
      }),
      ...options,
    }),
  );
  operatorCookie = await signIn('operator@exemplo.com');
  playerCookie = await signIn('player@exemplo.com');
}

const get = (url: string, token?: string, ip?: string) =>
  app.inject({
    method: 'GET',
    url,
    ...(token ? { cookies: { [ADMIN_SESSION_COOKIE]: token } } : {}),
    ...(ip ? { remoteAddress: ip } : {}),
  });

beforeEach(() => build());

describe('GET /api/v1/catalog/experiences', () => {
  it('refuses a request without a valid session (ADR-0005)', async () => {
    for (const token of [undefined, 'not-a-session-token']) {
      for (const url of [
        '/api/v1/catalog/experiences',
        '/api/v1/catalog/experiences/vuoo.typeshot/rooms',
      ]) {
        const response = await get(url, token);
        expect(response.statusCode).toBe(401);
        expect(response.json()).toMatchObject({ code: 'UNAUTHENTICATED' });
      }
    }
  });

  it('answers a signed-in user with listed experiences only', async () => {
    const response = await get('/api/v1/catalog/experiences', playerCookie);
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const body = catalogExperiencesResponseSchema.parse(response.json());
    expect(body.experiences.map((experience) => experience.key)).toEqual(['vuoo.typeshot']);
    expect(body.experiences[0]).toMatchObject({
      titleKey: 'typeshot.catalog.title',
      descriptionKey: 'typeshot.catalog.description',
      players: { min: 1, max: 100 },
      locales: ['pt-BR'],
    });
  });

  it('shows the hidden experiences to an operator', async () => {
    const body = (await get('/api/v1/catalog/experiences', operatorCookie)).json<{
      experiences: { key: string; visibility: string }[];
    }>();
    expect(body.experiences.map((experience) => experience.key)).toEqual(['vuoo.typeshot', HIDDEN]);
    expect(body.experiences[1]?.visibility).toBe('hidden');
  });
});

describe('GET /api/v1/catalog/experiences/:key/rooms', () => {
  it('lists the public rooms of the experience without owner, id or nickname', async () => {
    const response = await get('/api/v1/catalog/experiences/vuoo.typeshot/rooms', playerCookie);
    expect(response.statusCode).toBe(200);
    const body = catalogRoomsResponseSchema.parse(response.json());
    expect(body.rooms).toEqual([
      {
        name: 'Room TTT234',
        publicCode: 'TTT234',
        participantCount: 0,
        maxParticipants: 100,
        locale: 'pt-BR',
        joinable: true,
      },
    ]);
    const text = response.body;
    expect(text).not.toContain('createdBy');
    expect(text).not.toContain(ROOM_PUBLIC);
    expect(text).not.toContain('Player');
  });

  it('never lists a private room, even to its owner or an operator', async () => {
    for (const cookie of [playerCookie, operatorCookie]) {
      const response = await get('/api/v1/catalog/experiences/vuoo.typeshot/rooms', cookie);
      expect(response.body).not.toContain('TTT235');
    }
  });

  it('lists a private room once its owner makes it public', async () => {
    await memory.rooms.setVisibility(
      memory.repository.rooms.get(ROOM_PRIVATE)?.createdBy as never,
      ROOM_PRIVATE,
      'public',
    );
    const response = await get('/api/v1/catalog/experiences/vuoo.typeshot/rooms', playerCookie);
    expect(
      response.json<{ rooms: { publicCode: string }[] }>().rooms.map((r) => r.publicCode),
    ).toEqual(expect.arrayContaining(['TTT234', 'TTT235']));
  });

  it('marks a room as not joinable once it is full', async () => {
    const room = memory.repository.rooms.get(ROOM_PUBLIC);
    if (room) room.maxParticipants = 1;
    await memory.participantJoin.join('TTT234', 'Ana');
    const body = (await get('/api/v1/catalog/experiences/vuoo.typeshot/rooms', playerCookie)).json<{
      rooms: { participantCount: number; joinable: boolean }[];
    }>();
    expect(body.rooms[0]).toMatchObject({ participantCount: 1, joinable: false });
  });

  it('answers a hidden experience like an unknown one for a non-operator', async () => {
    for (const cookie of [playerCookie]) {
      const hidden = await get(`/api/v1/catalog/experiences/${HIDDEN}/rooms`, cookie);
      const unknown = await get('/api/v1/catalog/experiences/vuoo.nothing/rooms', cookie);
      expect(hidden.statusCode).toBe(404);
      expect(hidden.json()).toEqual(unknown.json());
      expect(hidden.json()).toMatchObject({ code: 'EXPERIENCE_NOT_FOUND' });
    }
  });

  it('lists the rooms of a hidden experience for an operator', async () => {
    const response = await get(`/api/v1/catalog/experiences/${HIDDEN}/rooms`, operatorCookie);
    expect(response.statusCode).toBe(200);
    expect(response.json<{ rooms: { publicCode: string }[] }>().rooms[0]?.publicCode).toBe(
      'HHH234',
    );
  });

  it('answers a malformed key as a missing experience', async () => {
    const response = await get('/api/v1/catalog/experiences/Not%20A%20Key/rooms', playerCookie);
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: 'EXPERIENCE_NOT_FOUND' });
  });
});

describe('catalog rate limit', () => {
  beforeEach(() => build({ catalogRequestsPerMinute: 3 }));

  it('refuses the request over the limit per IP, with Retry-After, across both routes', async () => {
    expect((await get('/api/v1/catalog/experiences', playerCookie)).statusCode).toBe(200);
    expect(
      (await get('/api/v1/catalog/experiences/vuoo.typeshot/rooms', playerCookie)).statusCode,
    ).toBe(200);
    expect((await get('/api/v1/catalog/experiences', playerCookie)).statusCode).toBe(200);

    const refused = await get('/api/v1/catalog/experiences/vuoo.typeshot/rooms', playerCookie);
    expect(refused.statusCode).toBe(429);
    expect(refused.json()).toMatchObject({ code: 'RATE_LIMITED' });
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('keeps the limit per IP', async () => {
    for (let i = 0; i < 3; i++) await get('/api/v1/catalog/experiences', playerCookie);
    expect((await get('/api/v1/catalog/experiences', playerCookie)).statusCode).toBe(429);
    expect((await get('/api/v1/catalog/experiences', playerCookie, '10.9.9.9')).statusCode).toBe(
      200,
    );
  });
});
