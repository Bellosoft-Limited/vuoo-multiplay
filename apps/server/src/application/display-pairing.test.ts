import type { RoomId, RoomSessionId, UserId } from '@vuoo/domain';
import { beforeEach, describe, expect, it } from 'vitest';

import { createDisplayCredentialResolver } from '../realtime/display-credentials.js';
import { hashToken } from '../security/tokens.js';
import {
  createDisplayPairing,
  PAIRING_CODE_TTL_MS,
  PairingCodeStore,
  type DisplayPairing,
} from './display-pairing.js';
import { createRoomLifecycle, type RoomLifecycle } from './room-lifecycle.js';
import { fakeClock, sequentialId } from './test-support.js';
import { InMemoryRoomLifecycleStore } from './test-support-room-lifecycle.js';
import { InMemoryRoomRepository, newRoom } from './test-support-rooms.js';

// (ADR-0008): the owner asks for a code, the big screen exchanges it for the Display credential.

const ADMIN = '019a0000-0000-7000-8000-0000000000a1' as UserId;
const OTHER_ADMIN = '019a0000-0000-7000-8000-0000000000b1' as UserId;
const ROOM = '019a0000-0000-7000-8000-00000000c001' as RoomId;
const SILENT_ROOM = '019a0000-0000-7000-8000-00000000c002' as RoomId;

let rooms: InMemoryRoomRepository;
let store: InMemoryRoomLifecycleStore;
let clock: ReturnType<typeof fakeClock>;
let lifecycle: RoomLifecycle;
let codes: PairingCodeStore;
let pairing: DisplayPairing;
let generated: string[];
let replaced: RoomSessionId[];

beforeEach(async () => {
  rooms = new InMemoryRoomRepository();
  store = new InMemoryRoomLifecycleStore(rooms);
  clock = fakeClock();
  codes = new PairingCodeStore({ now: () => clock.now().getTime() });
  lifecycle = createRoomLifecycle({
    store,
    generateId: sequentialId,
    now: clock.now,
    onSessionEnded: (roomSessionId) => {
      codes.revokeSession(roomSessionId);
    },
  });
  generated = [];
  replaced = [];
  let next = 0;
  pairing = createDisplayPairing({
    lookup: store,
    store: codes,
    manifestOf: (key) => (key === 'silent' ? { presentation: { display: 'none' } } : undefined),
    issueDisplayCredential: (administratorId, roomId, roomSessionId) =>
      lifecycle.issueDisplayCredential(administratorId, roomId, roomSessionId),
    onDisplayReplaced: (roomSessionId) => replaced.push(roomSessionId),
    // Scripted codes first, then distinct filler codes.
    generateCode: () => generated[next++] ?? `FILL${String(next)}`,
  });
  await rooms.insertRoom(newRoom({ id: ROOM, createdBy: ADMIN, publicCode: 'AAA234' }));
  await rooms.insertRoom(
    newRoom({ id: SILENT_ROOM, createdBy: ADMIN, publicCode: 'BBB234', experienceKey: 'silent' }),
  );
});

async function open(roomId: RoomId = ROOM) {
  const result = await lifecycle.open(ADMIN, roomId);
  if (!result.ok) throw new Error(result.code);
  return result.session;
}

async function issue(roomId: RoomId = ROOM) {
  const result = await pairing.issue(ADMIN, roomId);
  if (!result.ok) throw new Error(result.code);
  return result;
}

describe('issuing a pairing code', () => {
  it('gives a code that expires in 5 minutes, for the open session', async () => {
    generated.push('ABC234');
    const session = await open();

    const result = await issue();

    expect(result).toMatchObject({ ok: true, code: 'ABC234', roomSessionId: session.id });
    expect(result.expiresAt.getTime()).toBe(clock.now().getTime() + PAIRING_CODE_TTL_MS);
    expect(PAIRING_CODE_TTL_MS).toBe(5 * 60 * 1000);
  });

  it('a room that is not open has no code to give', async () => {
    expect(await pairing.issue(ADMIN, ROOM)).toEqual({ ok: false, code: 'ROOM_NOT_OPEN' });
    await open();
    await lifecycle.close(ADMIN, ROOM);
    expect(await pairing.issue(ADMIN, ROOM)).toEqual({ ok: false, code: 'ROOM_NOT_OPEN' });
  });

  it('another administrator room is ROOM_NOT_FOUND, like a missing one (ADR-0003)', async () => {
    await open();
    expect(await pairing.issue(OTHER_ADMIN, ROOM)).toEqual({ ok: false, code: 'ROOM_NOT_FOUND' });
    expect(await pairing.issue(ADMIN, '019a0000-0000-7000-8000-00000000ffff' as RoomId)).toEqual({
      ok: false,
      code: 'ROOM_NOT_FOUND',
    });
    expect(codes.size).toBe(0);
  });

  it('a game without a big screen offers no pairing (presentation.display none)', async () => {
    await open(SILENT_ROOM);
    expect(await pairing.issue(ADMIN, SILENT_ROOM)).toEqual({
      ok: false,
      code: 'DISPLAY_NOT_USED',
    });
    expect(codes.size).toBe(0);
  });

  it('never gives the same live code twice', async () => {
    await open();
    generated.push('ABC234', 'ABC234', 'DEF234');
    const otherRoom = '019a0000-0000-7000-8000-00000000c003' as RoomId;
    await rooms.insertRoom(newRoom({ id: otherRoom, createdBy: ADMIN, publicCode: 'CCC234' }));
    await open(otherRoom);

    expect((await issue(ROOM)).code).toBe('ABC234');
    expect((await issue(otherRoom)).code).toBe('DEF234');
  });
});

describe('exchanging a code for the Display credential', () => {
  it('gives a credential that authenticates as DISPLAY of the session; only its hash is stored', async () => {
    generated.push('ABC234');
    const session = await open();
    await issue();

    const redeemed = await pairing.redeem('ABC234');

    if (!redeemed.ok) throw new Error(redeemed.code);
    expect(redeemed.roomSessionId).toBe(session.id);
    expect(redeemed.credential).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(store.displayCredentials.has(redeemed.credential)).toBe(false);
    expect(store.displayCredentials.has(hashToken(redeemed.credential))).toBe(true);
    expect(await createDisplayCredentialResolver(store).resolve(redeemed.credential)).toMatchObject(
      { ok: true, identity: { clientType: 'DISPLAY', roomSessionId: session.id } },
    );
  });

  it('tells that the screens already connected to the session are replaced, once the exchange succeeds', async () => {
    generated.push('ABC234');
    const session = await open();
    await issue();
    expect(replaced).toEqual([]);

    await pairing.redeem('ABC234');
    await pairing.redeem('ABC234'); // refused: nothing is replaced

    expect(replaced).toEqual([session.id]);
  });

  it('is single use: the second exchange of the same code is refused as expired', async () => {
    generated.push('ABC234');
    await open();
    await issue();

    expect((await pairing.redeem('ABC234')).ok).toBe(true);
    expect(await pairing.redeem('ABC234')).toEqual({ ok: false, code: 'PAIRING_CODE_EXPIRED' });
    expect(store.displayCredentials.size).toBe(1);
  });

  it('two exchanges at the same time pair a single screen', async () => {
    generated.push('ABC234');
    await open();
    await issue();

    const results = await Promise.all([pairing.redeem('ABC234'), pairing.redeem('ABC234')]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, code: 'PAIRING_CODE_EXPIRED' }]);
    expect(store.displayCredentials.size).toBe(1);
  });

  it('refuses a code after 5 minutes, and still accepts it just before', async () => {
    generated.push('ABC234', 'DEF234');
    await open();
    await issue();
    clock.advance(PAIRING_CODE_TTL_MS - 1);
    expect((await pairing.redeem('ABC234')).ok).toBe(true);

    await issue();
    clock.advance(PAIRING_CODE_TTL_MS);
    expect(await pairing.redeem('DEF234')).toEqual({ ok: false, code: 'PAIRING_CODE_EXPIRED' });
  });

  it('a code that was never issued is invalid, not expired', async () => {
    await open();
    await issue();
    expect(await pairing.redeem('ZZZ999')).toEqual({ ok: false, code: 'PAIRING_CODE_INVALID' });
    expect(store.displayCredentials.size).toBe(0);
  });

  it('asking for a new code retires the previous one of the session', async () => {
    generated.push('ABC234', 'DEF234');
    await open();
    await issue();
    await issue();

    expect(await pairing.redeem('ABC234')).toEqual({ ok: false, code: 'PAIRING_CODE_EXPIRED' });
    expect((await pairing.redeem('DEF234')).ok).toBe(true);
  });

  it('pairing a second screen revokes the first screen credential', async () => {
    generated.push('ABC234', 'DEF234');
    await open();
    await issue();
    const first = await pairing.redeem('ABC234');
    await issue();
    const second = await pairing.redeem('DEF234');
    if (!first.ok || !second.ok) throw new Error('expected two pairings');

    const resolver = createDisplayCredentialResolver(store);
    expect(await resolver.resolve(first.credential)).toMatchObject({ code: 'SESSION_EXPIRED' });
    expect(await resolver.resolve(second.credential)).toMatchObject({ ok: true });
  });

  it('closing or restarting the room kills the codes of that session', async () => {
    generated.push('ABC234', 'DEF234');
    await open();
    await issue();
    await lifecycle.restart(ADMIN, ROOM);
    expect(await pairing.redeem('ABC234')).toEqual({ ok: false, code: 'PAIRING_CODE_EXPIRED' });

    await issue();
    await lifecycle.close(ADMIN, ROOM);
    expect(await pairing.redeem('DEF234')).toEqual({ ok: false, code: 'PAIRING_CODE_EXPIRED' });
    expect(store.displayCredentials.size).toBe(0);
  });

  it('a code of a session that already ended elsewhere (no onSessionEnded) gets no credential', async () => {
    generated.push('ABC234');
    await open();
    await issue();
    // Ends the session without telling the store, as if the notice had been lost.
    const bare = createRoomLifecycle({ store, generateId: sequentialId, now: clock.now });
    await bare.close(ADMIN, ROOM);

    expect(await pairing.redeem('ABC234')).toEqual({ ok: false, code: 'PAIRING_CODE_EXPIRED' });
    expect(store.displayCredentials.size).toBe(0);
  });

  it('a database failure gives the code back so the person can type it again', async () => {
    generated.push('ABC234');
    await open();
    await issue();
    let fail = true;
    const flaky = createDisplayPairing({
      lookup: store,
      store: codes,
      manifestOf: () => undefined,
      issueDisplayCredential: (administratorId, roomId, roomSessionId: RoomSessionId) => {
        if (fail) return Promise.reject(new Error('database down'));
        return lifecycle.issueDisplayCredential(administratorId, roomId, roomSessionId);
      },
      generateCode: () => 'XXX222',
    });

    await expect(flaky.redeem('ABC234')).rejects.toThrow('database down');
    fail = false;
    expect((await flaky.redeem('ABC234')).ok).toBe(true);
  });
});

describe('the code store', () => {
  it('keeps no plain code: only a keyed digest of it is in memory', () => {
    const local = new PairingCodeStore();
    local.issue('ABC234', {
      administratorId: ADMIN,
      roomId: ROOM,
      roomSessionId: '019a0000-0000-7000-8000-000000000001' as RoomSessionId,
    });
    const dump = JSON.stringify([...(local as unknown as { entries: Set<unknown> }).entries]);
    expect(dump).not.toContain('ABC234');
  });

  it('forgets spent codes after a while and caps its memory', () => {
    let now = 0;
    const local = new PairingCodeStore({ now: () => now, maxEntries: 3 });
    const session = (n: number) =>
      `019a0000-0000-7000-8000-00000000000${String(n)}` as RoomSessionId;
    const grant = (n: number) => ({
      administratorId: ADMIN,
      roomId: ROOM,
      roomSessionId: session(n),
    });
    // The same session asks again and again: each replaced code is remembered, the oldest is forgotten.
    for (let i = 1; i <= 5; i++) local.issue(`CODE2${String(i)}`, grant(1));
    expect(local.size).toBe(3);
    expect(local.claim('CODE21').status).toBe('unknown');
    expect(local.claim('CODE24').status).toBe('expired');
    expect(local.claim('CODE25').status).toBe('ok');
    local.finish('CODE25');

    now = PAIRING_CODE_TTL_MS + 11 * 60 * 1000;
    local.issue('LATER2', grant(9));
    expect(local.size).toBe(1);
  });

  it('never drops a live code of another user to make room: a full store refuses the new one', () => {
    const local = new PairingCodeStore({ maxEntries: 3 });
    const grant = (admin: string, n: number) => ({
      administratorId: admin as UserId,
      roomId: ROOM,
      roomSessionId: `019a0000-0000-7000-8000-00000000000${String(n)}` as RoomSessionId,
    });
    expect(local.issue('VICTIM', grant(ADMIN, 1))).toBeDefined();
    // Attackers fill the store with live codes of their own sessions, then keep asking.
    expect(local.issue('EVIL21', grant(OTHER_ADMIN, 2))).toBeDefined();
    expect(local.issue('EVIL22', grant(OTHER_ADMIN, 3))).toBeDefined();
    expect(local.issue('EVIL23', grant(OTHER_ADMIN, 4))).toBeUndefined();
    expect(local.claim('VICTIM').status).toBe('ok');
  });

  it('one user cannot hold more than a few entries, dead ones included', () => {
    const local = new PairingCodeStore({ maxEntries: 1_000 });
    const grant = (admin: string, n: number) => ({
      administratorId: admin as UserId,
      roomId: ROOM,
      roomSessionId: `019a0000-0000-7000-8000-00000000000${String(n)}` as RoomSessionId,
    });
    expect(local.issue('VICTIM', grant(ADMIN, 1))).toBeDefined();
    for (let i = 0; i < 200; i++) local.issue(`EV${String(1000 + i)}`, grant(OTHER_ADMIN, 2));
    expect(local.size).toBeLessThanOrEqual(21);
    expect(local.claim('VICTIM').status).toBe('ok');
  });
});
