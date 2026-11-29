import type { UserId, RoomId, RoomSessionId } from '@vuoo/domain';
import { typeshotExperience } from '@vuoo/typeshot';
import { beforeEach, describe, expect, it } from 'vitest';

import { createParticipantCredentialResolver } from '../realtime/participant-credentials.js';
import { hashToken } from '../security/tokens.js';
import { createParticipantJoin } from './participant-join.js';
import { inMemoryRooms, sequentialId } from './test-support.js';
import { newRoom } from './test-support-rooms.js';

const ADMIN = '019a0000-0000-7000-8000-0000000000a1' as UserId;
const ROOM = '019a0000-0000-7000-8000-00000000e001' as RoomId;
const CODE = 'JQK234';

let rooms: ReturnType<typeof inMemoryRooms>;

beforeEach(async () => {
  rooms = inMemoryRooms();
  await rooms.repository.insertRoom(
    newRoom({ id: ROOM, createdBy: ADMIN, publicCode: CODE, maxParticipants: 3 }),
  );
});

async function openRoom(): Promise<RoomSessionId> {
  const result = await rooms.roomLifecycle.open(ADMIN, ROOM);
  if (!result.ok) throw new Error(result.code);
  return result.session.id;
}

const join = (nickname: string, code = CODE) => rooms.participantJoin.join(code, nickname);

async function joined(nickname: string) {
  const result = await join(nickname);
  if (!result.ok) throw new Error(result.code);
  return result;
}

describe('participant join', () => {
  it('creates a participant in the active session and delivers a credential stored only as a hash', async () => {
    const sessionId = await openRoom();
    const result = await joined('Ana');

    expect(result).toMatchObject({ nickname: 'Ana', roomSessionId: sessionId });
    expect(result.credential).toMatch(/^[\w-]{43}$/);
    const stored = [...rooms.store.participantSessions.entries()];
    expect(stored).toHaveLength(1);
    expect(stored[0]?.[0]).toBe(hashToken(result.credential));
    expect(JSON.stringify(stored)).not.toContain(result.credential);
    expect(rooms.participants.participantsOf(sessionId)).toEqual([
      expect.objectContaining({ id: result.participantId, status: 'JOINING' }),
    ]);
  });

  it('returns the room locale chosen at creation (ADR-0011)', async () => {
    await openRoom();
    expect((await joined('Ana')).locale).toBe('en-GB');
    const other = '019a0000-0000-7000-8000-00000000e002' as RoomId;
    await rooms.repository.insertRoom(
      newRoom({ id: other, createdBy: ADMIN, publicCode: 'PTB234', locale: 'pt-BR' }),
    );
    const opened = await rooms.roomLifecycle.open(ADMIN, other);
    if (!opened.ok) throw new Error(opened.code);
    const result = await join('Bia', 'PTB234');
    expect(result).toMatchObject({ ok: true, locale: 'pt-BR' });
  });

  it('unknown code responds ROOM_NOT_FOUND', async () => {
    await openRoom();
    expect(await join('Ana', 'ZZZ999')).toEqual({ ok: false, code: 'ROOM_NOT_FOUND' });
  });

  it('room in draft or closed responds ROOM_NOT_OPEN', async () => {
    expect(await join('Ana')).toEqual({ ok: false, code: 'ROOM_NOT_OPEN' });
    await openRoom();
    await rooms.roomLifecycle.close(ADMIN, ROOM);
    expect(await join('Ana')).toEqual({ ok: false, code: 'ROOM_NOT_OPEN' });
  });

  it('archived room code is not accepted; another room can reuse it', async () => {
    await rooms.roomLifecycle.archive(ADMIN, ROOM);
    expect(await join('Ana')).toEqual({ ok: false, code: 'ROOM_NOT_FOUND' });

    const other = '019a0000-0000-7000-8000-00000000e002' as RoomId;
    await rooms.repository.insertRoom(newRoom({ id: other, createdBy: ADMIN, publicCode: CODE }));
    const opened = await rooms.roomLifecycle.open(ADMIN, other);
    if (!opened.ok) throw new Error(opened.code);
    expect(await joined('Ana')).toMatchObject({ roomSessionId: opened.session.id });
  });

  it('invalid nickname is rejected before opening the transaction', async () => {
    await openRoom();
    expect(await join(' a ')).toEqual({ ok: false, code: 'INVALID_NICKNAME' });
  });
});

describe('duplicate nickname on join', () => {
  it('gets a suffix from the normalized comparison', async () => {
    await openRoom();
    expect((await joined('Zoe')).nickname).toBe('Zoe');
    expect((await joined('Zoë')).nickname).toBe('Zoë 2');
    expect((await joined('ZOE')).nickname).toBe('ZOE 3');
  });

  it('concurrent joins with the same nickname get distinct suffixes', async () => {
    await openRoom();
    const results = await Promise.all([join('Bia'), join('Bia'), join('Bia')]);
    const names = results.map((r) => (r.ok ? r.nickname : r.code)).sort();
    expect(names).toEqual(['Bia', 'Bia 2', 'Bia 3']);
  });

  it('the nickname of someone who left is free again, because they were deleted (ADR-0012)', async () => {
    const sessionId = await openRoom();
    const ana = await joined('Ana');
    await rooms.participants.remove({ roomSessionId: sessionId, participantId: ana.participantId });
    expect((await joined('Ana')).nickname).toBe('Ana');
  });

  it('a participant disconnected beyond the window is deleted by the next join (ADR-0012)', async () => {
    const sessionId = await openRoom();
    const ana = await joined('Ana');
    const longAgo = new Date(Date.now() - 10 * 60_000);
    await rooms.participants.transition({
      roomSessionId: sessionId,
      participantId: ana.participantId,
      from: ['JOINING'],
      to: 'DISCONNECTED',
      at: longAgo,
    });
    expect((await joined('Ana')).nickname).toBe('Ana');
    expect(rooms.store.participants.has(ana.participantId)).toBe(false);
    expect(rooms.store.participantSessions.get(hashToken(ana.credential))).toBeUndefined();
  });

  it('a new session frees the nicknames of the previous one', async () => {
    await openRoom();
    await joined('Ana');
    await rooms.roomLifecycle.restart(ADMIN, ROOM);
    expect((await joined('Ana')).nickname).toBe('Ana');
  });
});

describe('multiple devices', () => {
  it('two joins from the same device create distinct participants', async () => {
    await openRoom();
    const first = await joined('Caio');
    const second = await joined('Caio');
    expect(second.participantId).not.toBe(first.participantId);
    expect(second.credential).not.toBe(first.credential);
  });
});

describe('participant limit', () => {
  it('a join beyond max_participants responds ROOM_FULL', async () => {
    await openRoom();
    for (const name of ['Ana', 'Bia', 'Caio']) await joined(name);
    expect(await join('Davi')).toEqual({ ok: false, code: 'ROOM_FULL' });
  });

  it('concurrent joins for the last seat: only one gets in', async () => {
    await openRoom();
    await joined('Ana');
    await joined('Bia');
    const results = await Promise.all([join('Caio'), join('Davi'), join('Eva')]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.code === 'ROOM_FULL')).toHaveLength(2);
  });

  it('quem saiu libera a vaga', async () => {
    const sessionId = await openRoom();
    const ana = await joined('Ana');
    await joined('Bia');
    await joined('Caio');
    await rooms.participants.remove({ roomSessionId: sessionId, participantId: ana.participantId });
    expect((await joined('Davi')).nickname).toBe('Davi');
  });

  it('restarting the room resets the count', async () => {
    await openRoom();
    for (const name of ['Ana', 'Bia', 'Caio']) await joined(name);
    await rooms.roomLifecycle.restart(ADMIN, ROOM);
    expect((await joined('Davi')).nickname).toBe('Davi');
  });
});

describe('presentation of the experience (ADR-0008)', () => {
  /** The same store, with a manifest variant and a run state chosen by the test. */
  function joinWith(options: { maxPlayers?: number }) {
    const manifest = {
      ...typeshotExperience.manifest,
      catalog: {
        ...typeshotExperience.manifest.catalog,
        players: { min: 1, max: options.maxPlayers ?? 100 },
      },
    };
    return createParticipantJoin({
      store: rooms.participants,
      manifestOf: () => manifest,
      generateId: sequentialId,
      now: () => new Date(),
    });
  }

  it('caps the seats at players.max even below the room limit', async () => {
    await openRoom();
    const capped = joinWith({ maxPlayers: 2 });
    expect((await capped.join(CODE, 'Ana')).ok).toBe(true);
    expect((await capped.join(CODE, 'Bia')).ok).toBe(true);
    expect(await capped.join(CODE, 'Caio')).toEqual({ ok: false, code: 'ROOM_FULL' });
  });

  it('an open room accepts joining before and while its game runs (ADR-0008)', async () => {
    const typeshotRoom = '019a0000-0000-7000-8000-00000000e003' as RoomId;
    await rooms.repository.insertRoom(
      newRoom({
        id: typeshotRoom,
        createdBy: ADMIN,
        publicCode: 'TYP234',
        experienceKey: 'vuoo.typeshot',
        locale: 'pt-BR',
      }),
    );
    const opened = await rooms.roomLifecycle.open(ADMIN, typeshotRoom);
    if (!opened.ok) throw new Error(opened.code);
    expect(rooms.experiences.inProgress(opened.session.id)).toBe(false);
    expect((await join('Ana', 'TYP234')).ok).toBe(true);

    const started = await rooms.experienceControl.execute(ADMIN, typeshotRoom, 'start', {
      automatic: true,
    });
    expect(started.ok).toBe(true);
    try {
      expect(rooms.experiences.inProgress(opened.session.id)).toBe(true);
      expect((await join('Bia', 'TYP234')).ok).toBe(true);
    } finally {
      await rooms.experienceControl.execute(ADMIN, typeshotRoom, 'stop');
    }
  });
});

describe('host rights at join (ADR-0008)', () => {
  const STRANGER = '019a0000-0000-7000-8000-0000000000b9' as UserId;
  const resolver = () => createParticipantCredentialResolver(rooms.participants);

  it('the owner joining with the session gets a credential that carries host rights', async () => {
    await openRoom();
    const owner = await rooms.participantJoin.join(CODE, 'Owner', { userId: ADMIN });
    if (!owner.ok) throw new Error(owner.code);
    expect(owner.isHost).toBe(true);
    expect(await resolver().resolve(owner.credential)).toMatchObject({
      ok: true,
      identity: { clientType: 'CONTROLLER', participant: { isHost: true } },
    });
  });

  it('another signed-in user and a guest join without host rights', async () => {
    await openRoom();
    for (const requester of [{ userId: STRANGER }, undefined]) {
      const result = await rooms.participantJoin.join(CODE, 'Guest', requester);
      if (!result.ok) throw new Error(result.code);
      expect(result.isHost).toBe(false);
      expect(await resolver().resolve(result.credential)).toMatchObject({
        ok: true,
        identity: { participant: { isHost: false } },
      });
    }
  });

  it('the participant stays unlinked from the user: nothing but the flag is stored', async () => {
    await openRoom();
    await rooms.participantJoin.join(CODE, 'Owner', { userId: ADMIN });
    const stored = JSON.stringify([
      ...rooms.store.participantSessions.values(),
      ...rooms.store.participants.values(),
    ]);
    expect(stored).not.toContain(ADMIN);
  });
});

describe('deletion on close or restart (ADR-0012)', () => {
  it.each(['close', 'restart'] as const)(
    '%s deletes the participants and their credentials',
    async (action) => {
      await openRoom();
      const ana = await joined('Ana');
      await rooms.roomLifecycle[action](ADMIN, ROOM);
      expect(rooms.store.participantSessions.get(hashToken(ana.credential))).toBeUndefined();
      expect(rooms.store.participants.has(ana.participantId)).toBe(false);
    },
  );
});
