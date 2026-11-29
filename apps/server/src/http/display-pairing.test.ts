import type { RoomId } from '@vuoo/domain';
import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app.js';
import {
  createDisplayPairing,
  PAIRING_CODE_TTL_MS,
  PairingCodeStore,
} from '../application/display-pairing.js';
import {
  fakeClock,
  inMemoryRooms,
  inMemoryUserAuth,
  testAppDependencies,
} from '../application/test-support.js';
import { newRoom } from '../application/test-support-rooms.js';
import { createDisplayCredentialResolver } from '../realtime/display-credentials.js';
import {
  DEFAULT_PAIRING_CODES_PER_USER_PER_MINUTE,
  DEFAULT_PAIRING_FAILURES_PER_IP_PER_MINUTE,
  DISPLAY_PAIR_PATH,
} from './display-pairing.js';
import { ADMIN_SESSION_COOKIE } from './session-cookie.js';

// (ADR-0008, docs/realtime-protocol.md §6.2): the pairing code over HTTP, with its brute force limits.

const PASSWORD = 'strong-password-123';
const ROOM_A = '019a0000-0000-7000-8000-00000000a001' as RoomId;
const ROOM_B = '019a0000-0000-7000-8000-00000000b001' as RoomId;
const SILENT_ROOM = '019a0000-0000-7000-8000-00000000a002' as RoomId;

let app: FastifyInstance;
let rooms: ReturnType<typeof inMemoryRooms>;
let clock: ReturnType<typeof fakeClock>;
let cookieA: string;
let cookieB: string;
let logs: string[];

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
  clock = fakeClock();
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
  await rooms.repository.insertRoom(
    newRoom({ id: SILENT_ROOM, createdBy: a.id, publicCode: 'CCC234', experienceKey: 'silent' }),
  );
  // The pairing wired to a clock the tests move, and to a game that has no big screen.
  const displayPairing = createDisplayPairing({
    lookup: rooms.store,
    store: new PairingCodeStore({ now: () => clock.now().getTime() }),
    manifestOf: (key) => (key === 'silent' ? { presentation: { display: 'none' } } : undefined),
    issueDisplayCredential: (administratorId, roomId, roomSessionId) =>
      rooms.roomLifecycle.issueDisplayCredential(administratorId, roomId, roomSessionId),
    generateCode: () => {
      const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
      return Array.from({ length: 6 }, () => alphabet[Math.floor(Math.random() * 31)]).join('');
    },
  });

  logs = [];
  app = buildApp(
    testAppDependencies({
      userSessions,
      localSignIn,
      rooms: rooms.rooms,
      roomLifecycle: rooms.roomLifecycle,
      displayPairing,
      now: clock.now,
    }),
    {
      logger: {
        level: 'info',
        stream: { write: (line: string) => void logs.push(line) },
      },
    },
  );
  cookieA = await adminCookie('a@exemplo.com');
  cookieB = await adminCookie('b@exemplo.com');
});

const open = (roomId: RoomId, cookie: string) =>
  app.inject({
    method: 'POST',
    url: `/api/v1/admin/rooms/${roomId}/open`,
    cookies: { [ADMIN_SESSION_COOKIE]: cookie },
  });

const requestCode = (roomId: string, cookie: string | undefined = cookieA) =>
  app.inject({
    method: 'POST',
    url: `/api/v1/admin/rooms/${roomId}/pairing-code`,
    ...(cookie ? { cookies: { [ADMIN_SESSION_COOKIE]: cookie } } : {}),
  });

const pair = (payload: unknown, remoteAddress = '10.0.0.1') =>
  app.inject({ method: 'POST', url: DISPLAY_PAIR_PATH, payload: payload as object, remoteAddress });

async function openedRoomCode(roomId: RoomId = ROOM_A): Promise<string> {
  await open(roomId, cookieA);
  const response = await requestCode(roomId);
  expect(response.statusCode).toBe(200);
  return response.json<{ code: string }>().code;
}

describe('POST /api/v1/admin/rooms/:roomId/pairing-code', () => {
  it('gives the owner a 6 character code with its expiry, never cached', async () => {
    await open(ROOM_A, cookieA);
    const response = await requestCode(ROOM_A);

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const body = response.json<{ code: string; expiresAt: string }>();
    expect(body.code).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
    expect(new Date(body.expiresAt).getTime()).toBe(clock.now().getTime() + PAIRING_CODE_TTL_MS);
    expect(Object.keys(body).sort()).toEqual(['code', 'expiresAt']);
  });

  it('needs the owner session', async () => {
    await open(ROOM_A, cookieA);
    expect((await requestCode(ROOM_A, '')).statusCode).toBe(401);
    expect((await requestCode(ROOM_A, 'not-a-session')).statusCode).toBe(401);
  });

  it('the room of another user, or a malformed id, responds 404 like a missing room (ADR-0003)', async () => {
    await open(ROOM_A, cookieA);
    for (const [roomId, cookie] of [
      [ROOM_A, cookieB],
      ['not-an-id', cookieA],
    ] as const) {
      const response = await requestCode(roomId, cookie);
      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject({ code: 'ROOM_NOT_FOUND' });
    }
  });

  it('a room that is not open responds 409 ROOM_NOT_OPEN', async () => {
    const response = await requestCode(ROOM_A);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: 'ROOM_NOT_OPEN' });
  });

  it('a game without a big screen responds 409 DISPLAY_NOT_USED', async () => {
    await open(SILENT_ROOM, cookieA);
    const response = await requestCode(SILENT_ROOM);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: 'DISPLAY_NOT_USED' });
  });

  it('limits how many codes one user can ask for per minute, and frees the user later', async () => {
    await open(ROOM_A, cookieA);
    for (let i = 0; i < DEFAULT_PAIRING_CODES_PER_USER_PER_MINUTE; i++) {
      expect((await requestCode(ROOM_A)).statusCode).toBe(200);
    }
    const refused = await requestCode(ROOM_A);
    expect(refused.statusCode).toBe(429);
    expect(refused.json()).toMatchObject({ code: 'RATE_LIMITED' });
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    // Another user is not affected, and the window moves on.
    await open(ROOM_B, cookieB);
    expect((await requestCode(ROOM_B, cookieB)).statusCode).toBe(200);
    clock.advance(61_000);
    expect((await requestCode(ROOM_A)).statusCode).toBe(200);
  });
});

describe('POST /api/v1/display/pair', () => {
  it('exchanges the code for the Display credential, with no session and no cache', async () => {
    const code = await openedRoomCode();
    const response = await pair({ code });

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const body = response.json<{ credential: string }>();
    expect(Object.keys(body)).toEqual(['credential']);
    expect(body.credential).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(
      await createDisplayCredentialResolver(rooms.store).resolve(body.credential),
    ).toMatchObject({ ok: true, identity: { clientType: 'DISPLAY' } });
  });

  it('takes the code as it was typed: lowercase, with spaces or a hyphen', async () => {
    const code = await openedRoomCode();
    const typed = `${code.slice(0, 3)}-${code.slice(3)}`.toLowerCase();
    expect((await pair({ code: typed })).statusCode).toBe(200);
  });

  it('a wrong code responds 404 PAIRING_CODE_INVALID', async () => {
    await openedRoomCode();
    const response = await pair({ code: '222222' });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: 'PAIRING_CODE_INVALID' });
  });

  it('a reused code responds 410 PAIRING_CODE_EXPIRED and pairs nothing more', async () => {
    const code = await openedRoomCode();
    expect((await pair({ code })).statusCode).toBe(200);
    const again = await pair({ code });
    expect(again.statusCode).toBe(410);
    expect(again.json()).toMatchObject({ code: 'PAIRING_CODE_EXPIRED' });
    expect(rooms.store.displayCredentials.size).toBe(1);
  });

  it('an expired code responds 410 PAIRING_CODE_EXPIRED', async () => {
    const code = await openedRoomCode();
    clock.advance(PAIRING_CODE_TTL_MS);
    const response = await pair({ code });
    expect(response.statusCode).toBe(410);
    expect(response.json()).toMatchObject({ code: 'PAIRING_CODE_EXPIRED' });
  });

  it('a code from before the room was closed responds 410', async () => {
    const code = await openedRoomCode();
    await app.inject({
      method: 'POST',
      url: `/api/v1/admin/rooms/${ROOM_A}/close`,
      cookies: { [ADMIN_SESSION_COOKIE]: cookieA },
    });
    expect((await pair({ code })).statusCode).toBe(410);
  });

  it.each([
    ['no body', undefined],
    ['no code', {}],
    ['short code', { code: 'ABC23' }],
    ['ambiguous character', { code: 'ABCO34' }],
    ['code that is not a string', { code: 234567 }],
    ['an extra field (a client never names the room)', { code: 'ABC234', roomId: ROOM_A }],
  ])('%s responds 400 INVALID_MESSAGE', async (_case, payload) => {
    const response = await pair(payload);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'INVALID_MESSAGE' });
  });

  it('never writes the code or the credential in the log', async () => {
    const code = await openedRoomCode();
    const paired = await pair({ code });
    await pair({ code: '222222' });
    const { credential } = paired.json<{ credential: string }>();
    const log = logs.join('\n');
    expect(log).toContain('display paired');
    expect(log).not.toContain(code);
    expect(log).not.toContain(credential);
    expect(log).not.toContain('222222');
  });
});

describe('brute force limits on the exchange', () => {
  it('stops an address after too many failures, even for a correct code, and says when to retry', async () => {
    const code = await openedRoomCode();
    for (let i = 0; i < DEFAULT_PAIRING_FAILURES_PER_IP_PER_MINUTE; i++) {
      expect((await pair({ code: '222222' }, '10.0.0.9')).statusCode).toBe(404);
    }
    const blocked = await pair({ code }, '10.0.0.9');
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toMatchObject({ code: 'RATE_LIMITED' });
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(rooms.store.displayCredentials.size).toBe(0);

    // Another address still pairs; the blocked one is freed after the window.
    expect((await pair({ code }, '10.0.0.10')).statusCode).toBe(200);
    clock.advance(61_000);
    expect((await pair({ code: '222222' }, '10.0.0.9')).statusCode).toBe(404);
  });

  it('counts the failures of one IPv6 /64 together, so rotating addresses does not multiply the limit', async () => {
    const code = await openedRoomCode();
    for (let i = 0; i < DEFAULT_PAIRING_FAILURES_PER_IP_PER_MINUTE; i++) {
      expect((await pair({ code: '222222' }, `2001:db8:1:2::${String(i + 1)}`)).statusCode).toBe(
        404,
      );
    }
    expect((await pair({ code }, '2001:db8:1:2::ffff')).statusCode).toBe(429);
    expect((await pair({ code }, '2001:db8:1:3::1')).statusCode).toBe(200);
  });

  it('counts malformed and reused codes as failures too', async () => {
    const code = await openedRoomCode();
    expect((await pair({ code }, '10.0.0.9')).statusCode).toBe(200);
    for (let i = 0; i < DEFAULT_PAIRING_FAILURES_PER_IP_PER_MINUTE / 2; i++) {
      expect((await pair({ code: 'bad' }, '10.0.0.9')).statusCode).toBe(400);
      expect((await pair({ code }, '10.0.0.9')).statusCode).toBe(410);
    }
    expect((await pair({ code: '222222' }, '10.0.0.9')).statusCode).toBe(429);
  });

  it('pairings that work never count: many screens behind one Wi-Fi address', async () => {
    await open(ROOM_A, cookieA);
    for (let i = 0; i < DEFAULT_PAIRING_FAILURES_PER_IP_PER_MINUTE * 2; i++) {
      const issued = await requestCode(ROOM_A);
      if (issued.statusCode === 429) {
        clock.advance(61_000);
        continue;
      }
      const { code } = issued.json<{ code: string }>();
      expect((await pair({ code }, '10.0.0.9')).statusCode).toBe(200);
    }
    expect((await pair({ code: '222222' }, '10.0.0.9')).statusCode).toBe(404);
  });

  it('the exchange route needs no session cookie and ignores a foreign one', async () => {
    const code = await openedRoomCode();
    const response = await app.inject({
      method: 'POST',
      url: DISPLAY_PAIR_PATH,
      payload: { code },
      cookies: { [ADMIN_SESSION_COOKIE]: cookieB },
    });
    expect(response.statusCode).toBe(200);
    // The credential belongs to the room the code named, not to the cookie's user.
    const { credential } = response.json<{ credential: string }>();
    expect(await createDisplayCredentialResolver(rooms.store).resolve(credential)).toMatchObject({
      ok: true,
      identity: { room: { roomId: ROOM_A } },
    });
  });
});
