import { participantJoinResponseSchema } from '@vuoo/contracts';
import type { UserId, RoomId } from '@vuoo/domain';
import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app.js';
import {
  fakeClock,
  inMemoryRooms,
  inMemoryUserAuth,
  TEST_ADMIN_ORIGIN,
  testAppDependencies,
} from '../application/test-support.js';
import { newRoom } from '../application/test-support-rooms.js';
import { createParticipantCredentialResolver } from '../realtime/participant-credentials.js';
import { PARTICIPANT_JOIN_PATH } from './participant-join.js';
import { ADMIN_SESSION_COOKIE } from './session-cookie.js';

const ADMIN = '019a0000-0000-7000-8000-0000000000a1' as UserId;
const ROOM = '019a0000-0000-7000-8000-00000000f001' as RoomId;
const CODE = 'MNP234';

let app: FastifyInstance;
let rooms: ReturnType<typeof inMemoryRooms>;
let clock: ReturnType<typeof fakeClock>;
const logs: string[] = [];

beforeEach(async () => {
  rooms = inMemoryRooms();
  clock = fakeClock();
  logs.length = 0;
  await rooms.repository.insertRoom(
    newRoom({ id: ROOM, createdBy: ADMIN, publicCode: CODE, maxParticipants: 2 }),
  );
  app = buildApp(
    testAppDependencies({
      participantJoin: rooms.participantJoin,
      joinAttemptsPerMinute: 5,
      now: clock.now,
    }),
    {
      logger: {
        level: 'info',
        stream: { write: (line: string) => logs.push(line) },
      },
    },
  );
});

const post = (payload: unknown, ip = '10.0.0.1') =>
  app.inject({
    method: 'POST',
    url: PARTICIPANT_JOIN_PATH,
    payload: payload as object,
    remoteAddress: ip,
  });

async function openRoom() {
  const result = await rooms.roomLifecycle.open(ADMIN, ROOM);
  if (!result.ok) throw new Error(result.code);
  return result;
}

describe(`POST ${PARTICIPANT_JOIN_PATH}`, () => {
  it('201 with participantId, final nickname and credential, without cache and without administrative session', async () => {
    await openRoom();
    const response = await post({ publicCode: ' mnp234 ', nickname: '  Ana  ' });

    expect(response.statusCode).toBe(201);
    expect(response.headers['cache-control']).toBe('no-store');
    const body = participantJoinResponseSchema.parse(response.json());
    expect(body.nickname).toBe('Ana');
    expect(logs.join('')).not.toContain(body.credential);
    expect(logs.join('')).not.toContain('Ana');
  });

  it('the response carries the room locale for the first screens (ADR-0011)', async () => {
    await rooms.repository.insertRoom(
      newRoom({
        id: '019a0000-0000-7000-8000-00000000e002' as RoomId,
        createdBy: ADMIN,
        publicCode: 'PTB234',
        locale: 'pt-BR',
      }),
    );
    const portuguese = await rooms.roomLifecycle.open(
      ADMIN,
      '019a0000-0000-7000-8000-00000000e002' as RoomId,
    );
    if (!portuguese.ok) throw new Error(portuguese.code);
    await openRoom();
    expect((await post({ publicCode: 'PTB234', nickname: 'Ana' })).json()).toMatchObject({
      locale: 'pt-BR',
    });
    expect((await post({ publicCode: CODE, nickname: 'Bia' })).json()).toMatchObject({
      locale: 'en-GB',
    });
  });

  it('duplicate nickname receives a suffix', async () => {
    await openRoom();
    await post({ publicCode: CODE, nickname: 'Ana' });
    const response = await post({ publicCode: CODE, nickname: 'ANA' });
    expect(response.json()).toMatchObject({ nickname: 'ANA 2' });
  });

  it.each([
    ['empty body', {}],
    ['short nickname', { publicCode: CODE, nickname: 'A' }],
    ['nickname with invisible character', { publicCode: CODE, nickname: 'An​a' }],
    ['code outside the alphabet', { publicCode: 'ABC10O', nickname: 'Ana' }],
    [
      'extra field (participantId from the client)',
      { publicCode: CODE, nickname: 'Ana', participantId: ROOM },
    ],
  ])('400 INVALID_MESSAGE: %s', async (_caso, payload) => {
    await openRoom();
    const response = await post(payload);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'INVALID_MESSAGE' });
  });

  it('body above the limit is refused', async () => {
    await openRoom();
    const response = await post({ publicCode: CODE, nickname: 'x'.repeat(4000) });
    expect(response.statusCode).toBe(413);
    expect(response.json()).toMatchObject({ code: 'INVALID_MESSAGE' });
  });

  it('404 ROOM_NOT_FOUND for unknown code', async () => {
    const response = await post({ publicCode: 'ZZZ999', nickname: 'Ana' });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: 'ROOM_NOT_FOUND' });
  });

  it('409 ROOM_NOT_OPEN for closed room', async () => {
    const response = await post({ publicCode: CODE, nickname: 'Ana' });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: 'ROOM_NOT_OPEN' });
  });

  it('409 ROOM_FULL above the room limit', async () => {
    await openRoom();
    await post({ publicCode: CODE, nickname: 'Ana' });
    await post({ publicCode: CODE, nickname: 'Bia' });
    const response = await post({ publicCode: CODE, nickname: 'Caio' });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: 'ROOM_FULL' });
  });

  it('429 RATE_LIMITED per IP with Retry-After; another IP keeps joining', async () => {
    for (let i = 0; i < 5; i++) await post({ publicCode: 'ZZZ999', nickname: 'Ana' });
    const blocked = await post({ publicCode: CODE, nickname: 'Ana' });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toMatchObject({ code: 'RATE_LIMITED' });
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);

    expect((await post({ publicCode: 'ZZZ999', nickname: 'Ana' }, '10.0.0.2')).statusCode).toBe(
      404,
    );
    clock.advance(60_000);
    expect((await post({ publicCode: 'ZZZ999', nickname: 'Ana' })).statusCode).toBe(404);
  });

  it('public route is not under /api/v1/admin and does not require an origin', async () => {
    await openRoom();
    expect(PARTICIPANT_JOIN_PATH.startsWith('/api/v1/admin')).toBe(false);
    const response = await app.inject({
      method: 'POST',
      url: PARTICIPANT_JOIN_PATH,
      payload: { publicCode: CODE, nickname: 'Ana' },
      headers: { origin: 'https://other-site.exemplo' },
    });
    expect(response.statusCode).toBe(201);
  });
});

describe(`POST ${PARTICIPANT_JOIN_PATH}: host rights of the room owner (ADR-0008)`, () => {
  const PASSWORD = 'strong-password-123';

  async function setup() {
    const auth = inMemoryUserAuth();
    const owner = await auth.localSignIn.createUser({
      email: 'owner@exemplo.com',
      displayName: 'Owner',
      password: PASSWORD,
      isOperator: false,
    });
    if (!owner.ok) throw new Error('owner not created');
    const memory = inMemoryRooms();
    const roomId = '019a0000-0000-7000-8000-00000000f0a1' as RoomId;
    await memory.repository.insertRoom(
      newRoom({ id: roomId, createdBy: owner.id, publicCode: 'HST234' }),
    );
    const opened = await memory.roomLifecycle.open(owner.id, roomId);
    if (!opened.ok) throw new Error(opened.code);
    const server = buildApp(
      testAppDependencies({
        userSessions: auth.userSessions,
        localSignIn: auth.localSignIn,
        participantJoin: memory.participantJoin,
      }),
    );
    const login = await server.inject({
      method: 'POST',
      url: '/api/v1/admin/auth/login',
      payload: { email: 'owner@exemplo.com', password: PASSWORD },
    });
    const cookie = new RegExp(`${ADMIN_SESSION_COOKIE}=([^;]+)`).exec(
      String(login.headers['set-cookie']),
    )?.[1];
    if (!cookie) throw new Error('login failed');
    const joinAs = (nickname: string, headers: Record<string, string>) =>
      server.inject({
        method: 'POST',
        url: PARTICIPANT_JOIN_PATH,
        payload: { publicCode: 'HST234', nickname },
        headers,
      });
    const hostRights = async (response: Awaited<ReturnType<typeof joinAs>>) => {
      const { credential } = participantJoinResponseSchema.parse(response.json());
      const resolved = await createParticipantCredentialResolver(memory.participants).resolve(
        credential,
      );
      return resolved.ok ? resolved.identity.participant?.isHost : undefined;
    };
    return { cookie, joinAs, hostRights };
  }

  it('the owner session from a trusted origin grants host rights; the body is the same as for anyone', async () => {
    const { cookie, joinAs, hostRights } = await setup();
    const response = await joinAs('Owner', {
      cookie: `${ADMIN_SESSION_COOKIE}=${cookie}`,
      origin: TEST_ADMIN_ORIGIN,
    });
    expect(response.statusCode).toBe(201);
    expect(Object.keys(response.json<object>()).sort()).toEqual([
      'credential',
      'locale',
      'nickname',
      'participantId',
    ]);
    expect(await hostRights(response)).toBe(true);
  });

  it('a foreign origin, a missing or an invalid cookie join without host rights, never with an error', async () => {
    const { cookie, joinAs, hostRights } = await setup();
    const attempts: Record<string, string>[] = [
      { cookie: `${ADMIN_SESSION_COOKIE}=${cookie}`, origin: 'https://evil.example' },
      { origin: TEST_ADMIN_ORIGIN },
      { cookie: `${ADMIN_SESSION_COOKIE}=not-a-session`, origin: TEST_ADMIN_ORIGIN },
    ];
    for (const headers of attempts) {
      const response = await joinAs('Guest', headers);
      expect(response.statusCode).toBe(201);
      expect(await hostRights(response)).toBe(false);
    }
  });
});
