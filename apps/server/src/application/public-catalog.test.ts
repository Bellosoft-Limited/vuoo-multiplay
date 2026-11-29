import { PUBLIC_CODE_ALPHABET, type RoomId, type UserId } from '@vuoo/domain';
import { createExperienceRegistry } from '@vuoo/experience-sdk';
import { defineTypeshot } from '@vuoo/typeshot';
import { beforeEach, describe, expect, it } from 'vitest';

import { createPublicCatalog, isJoinableNow, PUBLIC_ROOM_LIST_LIMIT } from './public-catalog.js';
import { inMemoryRooms } from './test-support.js';
import { defineSampleExperience, SAMPLE_KEY } from './test-support-experiences.js';
import { newRoom } from './test-support-rooms.js';

// TypeShot is listed and a hidden fixture is not, the two declarations the catalog is built from (ADR-0006).
const HIDDEN = SAMPLE_KEY;
const hiddenExperience = defineSampleExperience({ catalog: { order: 900, visibility: 'hidden' } });
const registry = createExperienceRegistry([hiddenExperience, defineTypeshot()]);
const OWNER = '019a0000-0000-7000-8000-0000000000a1' as UserId;
const TYPESHOT = 'vuoo.typeshot';

const GUEST = { isOperator: false };
const OPERATOR = { isOperator: true };

let memory: ReturnType<typeof inMemoryRooms>;
let catalog: ReturnType<typeof createPublicCatalog>;
let sequence = 0;

beforeEach(() => {
  memory = inMemoryRooms();
  catalog = createPublicCatalog({
    experiences: registry,
    rooms: memory.publicRooms,
    // The listed experiences accept late joins, so the run state never changes `joinable` here (see isJoinableNow).
    now: () => new Date(),
  });
});

/** Distinct valid public codes: `PQR` plus two digits of the sequence in the code alphabet and a fixed letter. */
const codeFor = (n: number) =>
  `PQR${PUBLIC_CODE_ALPHABET[n % 31] ?? '2'}${PUBLIC_CODE_ALPHABET[Math.floor(n / 31) % 31] ?? '2'}A`;

/** A room in the repository; opened (OPEN with an ACTIVE session) unless told otherwise. */
async function addRoom(
  overrides: Partial<Parameters<typeof newRoom>[0]> = {},
  { open = true }: { open?: boolean } = {},
) {
  sequence += 1;
  const id = `019a0000-0000-7000-8000-00000000c${sequence.toString().padStart(3, '0')}` as RoomId;
  const publicCode = codeFor(sequence);
  await memory.repository.insertRoom(
    newRoom({
      id,
      createdBy: OWNER,
      publicCode,
      name: `Room ${String(sequence)}`,
      experienceKey: TYPESHOT,
      visibility: 'public',
      createdAt: new Date(Date.UTC(2026, 10, 28, 10, sequence)),
      ...overrides,
    }),
  );
  if (open) {
    const opened = await memory.roomLifecycle.open(OWNER, id);
    if (!opened.ok) throw new Error(opened.code);
  }
  return { id, publicCode };
}

async function listedCodes(experienceKey = TYPESHOT, viewer = GUEST) {
  const result = await catalog.listRooms(experienceKey, viewer);
  if (!result.ok) throw new Error(result.code);
  return result.rooms.map((room) => room.publicCode);
}

describe('listExperiences', () => {
  it('lists only the listed experiences for a guest, with keys instead of text', () => {
    expect(catalog.listExperiences()).toEqual([
      {
        key: 'vuoo.typeshot',
        name: 'TypeShot',
        titleKey: 'typeshot.catalog.title',
        descriptionKey: 'typeshot.catalog.description',
        icon: 'assets/icon.svg',
        players: { min: 1, max: 100 },
        locales: ['pt-BR'],
        visibility: 'listed',
      },
    ]);
  });

  it('shows hidden experiences to operators, after the listed ones by catalog order', () => {
    const keys = catalog.listExperiences(OPERATOR).map((experience) => experience.key);
    expect(keys).toEqual(['vuoo.typeshot', HIDDEN]);
    expect(catalog.listExperiences(OPERATOR)[1]?.visibility).toBe('hidden');
  });

  it('does not expose anything of the server side of the manifest', () => {
    for (const experience of catalog.listExperiences(OPERATOR)) {
      expect(Object.keys(experience).sort()).toEqual([
        'descriptionKey',
        'icon',
        'key',
        'locales',
        'name',
        'players',
        'titleKey',
        'visibility',
      ]);
    }
  });
});

describe('listRooms', () => {
  it('lists a public room with an active session, without owner or participants', async () => {
    const { publicCode } = await addRoom({ locale: 'pt-BR', maxParticipants: 20, name: 'Final' });
    const result = await catalog.listRooms(TYPESHOT, GUEST);
    expect(result).toEqual({
      ok: true,
      rooms: [
        {
          name: 'Final',
          publicCode,
          participantCount: 0,
          maxParticipants: 20,
          locale: 'pt-BR',
          joinable: true,
        },
      ],
    });
  });

  it('never lists a private room', async () => {
    await addRoom({ visibility: 'private' });
    expect(await listedCodes()).toEqual([]);
  });

  it('lists only rooms that are open with an active session', async () => {
    const draft = await addRoom({}, { open: false });
    const closed = await addRoom();
    await memory.roomLifecycle.close(OWNER, closed.id);
    const archived = await addRoom({}, { open: false });
    await memory.roomLifecycle.archive(OWNER, archived.id);
    const open = await addRoom();
    expect(await listedCodes()).toEqual([open.publicCode]);
    expect([draft, closed, archived].map((room) => room.publicCode)).not.toContain(open.publicCode);
  });

  it('lists only the rooms of the requested experience, most recent first', async () => {
    const first = await addRoom();
    const second = await addRoom();
    await addRoom({ experienceKey: HIDDEN });
    expect(await listedCodes()).toEqual([second.publicCode, first.publicCode]);
  });

  it('follows a change of visibility', async () => {
    const room = await addRoom({ visibility: 'private' });
    expect(await listedCodes()).toEqual([]);
    await memory.rooms.setVisibility(OWNER, room.id, 'public');
    expect(await listedCodes()).toEqual([room.publicCode]);
    await memory.rooms.setVisibility(OWNER, room.id, 'private');
    expect(await listedCodes()).toEqual([]);
  });

  it('counts the participants that hold a seat and marks a full room as not joinable', async () => {
    const room = await addRoom({ maxParticipants: 2 });
    await memory.participantJoin.join(room.publicCode, 'Ana');
    let result = await catalog.listRooms(TYPESHOT, GUEST);
    expect(result).toMatchObject({ ok: true, rooms: [{ participantCount: 1, joinable: true }] });

    await memory.participantJoin.join(room.publicCode, 'Beto');
    result = await catalog.listRooms(TYPESHOT, GUEST);
    expect(result).toMatchObject({ ok: true, rooms: [{ participantCount: 2, joinable: false }] });
  });

  it('never carries a nickname', async () => {
    const room = await addRoom();
    await memory.participantJoin.join(room.publicCode, 'Ana');
    expect(JSON.stringify(await catalog.listRooms(TYPESHOT, GUEST))).not.toContain('Ana');
  });

  it('answers a hidden experience like an unknown one for a guest, and lists it for an operator', async () => {
    const room = await addRoom({ experienceKey: HIDDEN });
    expect(await catalog.listRooms(HIDDEN, GUEST)).toEqual({
      ok: false,
      code: 'EXPERIENCE_NOT_FOUND',
    });
    expect(await catalog.listRooms('vuoo.unknown', GUEST)).toEqual({
      ok: false,
      code: 'EXPERIENCE_NOT_FOUND',
    });
    expect(await listedCodes(HIDDEN, OPERATOR)).toEqual([room.publicCode]);
  });

  it('asks the store for at most the list limit', async () => {
    const limits: number[] = [];
    const capped = createPublicCatalog({
      experiences: registry,
      rooms: {
        listPublicRooms: (_key, _cutoff, limit) => {
          limits.push(limit);
          return Promise.resolve([]);
        },
      },
      now: () => new Date(),
    });
    await capped.listRooms(TYPESHOT, GUEST);
    expect(limits).toEqual([PUBLIC_ROOM_LIST_LIMIT]);
  });
});

describe('isJoinableNow', () => {
  const manifest = (max = 100) => ({
    catalog: { ...hiddenExperience.manifest.catalog, players: { min: 1, max } },
  });

  it('is joinable while a seat is free', () => {
    const base = { manifest: manifest() };
    expect(isJoinableNow({ ...base, participantCount: 4, maxParticipants: 5 })).toBe(true);
    expect(isJoinableNow({ ...base, participantCount: 5, maxParticipants: 5 })).toBe(false);
    expect(isJoinableNow({ ...base, participantCount: 6, maxParticipants: 5 })).toBe(false);
  });

  it('caps the seats at players.max of the experience (ADR-0008)', () => {
    const base = { manifest: manifest(4), maxParticipants: 100 };
    expect(isJoinableNow({ ...base, participantCount: 3 })).toBe(true);
    expect(isJoinableNow({ ...base, participantCount: 4 })).toBe(false);
  });
});
