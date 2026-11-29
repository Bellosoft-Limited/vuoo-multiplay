import type { RoomId, UserId } from '@vuoo/domain';
import {
  MAX_OPEN_ROOMS_PER_USER,
  MAX_ROOM_CREATIONS_PER_WINDOW,
  PUBLIC_CODE_PATTERN,
} from '@vuoo/domain';
import { describe, expect, it } from 'vitest';

import { createExperienceRegistry } from '@vuoo/experience-sdk';

import { experienceRegistry } from '../experiences.js';
import { generatePublicCode } from '../security/public-code.js';
import { createRoomCreation } from './room-creation.js';
import { sequentialId } from './test-support.js';
import { defineSampleExperience } from './test-support-experiences.js';
import { InMemoryRoomRepository } from './test-support-rooms.js';

const ADMIN = '019a0000-0000-7000-8000-0000000000aa' as UserId;
const NOW = new Date('2026-11-06T10:00:00Z');

/** A game in both locales next to TypeShot (pt-BR only), to prove that creation stores the requested locale. */
const bilingual = createExperienceRegistry([defineSampleExperience()]);

function setup(codes?: string[], experiences = experienceRegistry) {
  const repository = new InMemoryRoomRepository();
  const queue = codes ? [...codes] : undefined;
  const creation = createRoomCreation({
    repository,
    experiences,
    generateId: sequentialId,
    generatePublicCode: queue ? () => queue.shift() ?? 'ZZZZZZ' : generatePublicCode,
    now: () => NOW,
  });
  return { repository, creation };
}

const input = (overrides: Record<string, unknown> = {}) => ({
  name: 'Expo activation',
  experienceKey: 'vuoo.typeshot',
  experienceConfig: {},
  // TypeShot plays only in pt-BR, its word repertoire (manifest `locales`).
  locale: 'pt-BR' as const,
  maxParticipants: 100,
  visibility: 'private' as const,
  ...overrides,
});

describe('createRoom', () => {
  it('creates an administrator DRAFT room, with public code and normalized configuration', async () => {
    const { creation, repository } = setup();
    const result = await creation.createRoom(ADMIN, input());
    if (!result.ok) throw new Error('should create');

    expect(result.room).toMatchObject({
      name: 'Expo activation',
      status: 'DRAFT',
      createdBy: ADMIN,
      experienceKey: 'vuoo.typeshot',
      experienceConfig: { wordsPerGame: 20, lateToleranceMs: 3000 },
      createdAt: NOW,
    });
    expect(result.room.publicCode).toMatch(PUBLIC_CODE_PATTERN);
    expect(repository.rooms.get(result.room.id)?.createdBy).toBe(ADMIN);
  });

  it.each(['pt-BR', 'en-GB'] as const)(
    'stores the requested locale %s on the room (ADR-0011)',
    async (locale) => {
      const { creation, repository } = setup(undefined, bilingual);
      const result = await creation.createRoom(
        ADMIN,
        input({ experienceKey: 'vuoo.sample', locale }),
      );
      if (!result.ok) throw new Error('should create');
      expect(result.room.locale).toBe(locale);
      expect(repository.rooms.get(result.room.id)?.locale).toBe(locale);
    },
  );

  it('refuses a locale the experience does not support (TypeShot: pt-BR only), without creating a room', async () => {
    const { creation, repository } = setup();
    expect(await creation.createRoom(ADMIN, input({ locale: 'en-GB' }))).toEqual({
      ok: false,
      code: 'LOCALE_NOT_SUPPORTED',
    });
    expect(repository.rooms.size).toBe(0);
    const supported = await creation.createRoom(ADMIN, input({ locale: 'pt-BR' }));
    expect(supported.ok).toBe(true);
  });

  it('rejects an unknown experience', async () => {
    const { creation, repository } = setup();
    expect(await creation.createRoom(ADMIN, input({ experienceKey: 'vuoo.inexistente' }))).toEqual({
      ok: false,
      code: 'INVALID_MESSAGE',
    });
    expect(repository.rooms.size).toBe(0);
  });

  it('validates the configuration by the experience configurationSchema (ADR-0006)', async () => {
    const { creation, repository } = setup();
    const result = await creation.createRoom(
      ADMIN,
      input({ experienceConfig: { wordsPerGame: -1 } }),
    );
    expect(result).toEqual({
      ok: false,
      code: 'INVALID_CONFIGURATION',
      fields: ['wordsPerGame'],
    });
    expect(repository.rooms.size).toBe(0);
  });

  it('tries another code when the drawn one is already in use', async () => {
    const { creation } = setup(['AAAAAA', 'AAAAAA', 'BBBBBB']);
    const first = await creation.createRoom(ADMIN, input());
    const second = await creation.createRoom(ADMIN, input());
    expect(first.ok && first.room.publicCode).toBe('AAAAAA');
    expect(second.ok && second.room.publicCode).toBe('BBBBBB');
  });

  it('fails after 5 consecutive collisions, without creating a room', async () => {
    const { creation, repository } = setup(['AAAAAA', ...Array<string>(5).fill('AAAAAA')]);
    await creation.createRoom(ADMIN, input());
    await expect(creation.createRoom(ADMIN, input())).rejects.toThrow();
    expect(repository.rooms.size).toBe(1);
  });
});

describe('generatePublicCode', () => {
  it('generates 6 characters from the unambiguous alphabet (ADR-0006)', () => {
    for (let i = 0; i < 500; i++) expect(generatePublicCode()).toMatch(PUBLIC_CODE_PATTERN);
  });

  it('does not repeat in a short sequence (random, not sequential)', () => {
    const codes = new Set(Array.from({ length: 200 }, generatePublicCode));
    expect(codes.size).toBe(200);
  });
});

describe('createRoom visibility (ADR-0006)', () => {
  it('stores the visibility chosen by the host', async () => {
    const { creation, repository } = setup();
    const result = await creation.createRoom(ADMIN, input({ visibility: 'public' }));
    if (!result.ok) throw new Error('should create');
    expect(result.room.visibility).toBe('public');
    expect(repository.rooms.get(result.room.id)?.visibility).toBe('public');
  });
});

describe('createRoom limits (ADR-0006)', () => {
  const OTHER = '019a0000-0000-7000-8000-0000000000bb' as UserId;

  /** A creation use case over a clock the test advances. */
  function timed() {
    const repository = new InMemoryRoomRepository();
    let at = NOW.getTime();
    const creation = createRoomCreation({
      repository,
      experiences: experienceRegistry,
      generateId: sequentialId,
      generatePublicCode,
      now: () => new Date(at),
    });
    return {
      repository,
      creation,
      advance: (ms: number) => {
        at += ms;
      },
    };
  }

  it('refuses the 4th draft or open room with OPEN_ROOM_LIMIT_REACHED', async () => {
    const { creation, repository } = timed();
    for (let i = 0; i < MAX_OPEN_ROOMS_PER_USER; i++) {
      expect((await creation.createRoom(ADMIN, input())).ok).toBe(true);
    }
    expect(await creation.createRoom(ADMIN, input())).toEqual({
      ok: false,
      code: 'OPEN_ROOM_LIMIT_REACHED',
    });
    expect(repository.rooms.size).toBe(MAX_OPEN_ROOMS_PER_USER);
  });

  it('frees the place as soon as a room is closed (ADR-0006)', async () => {
    const { creation, repository } = timed();
    const ids: RoomId[] = [];
    for (let i = 0; i < MAX_OPEN_ROOMS_PER_USER; i++) {
      const result = await creation.createRoom(ADMIN, input());
      if (result.ok) ids.push(result.room.id);
    }
    repository.setStatus(ids[1] as RoomId, 'OPEN');
    expect(await creation.createRoom(ADMIN, input())).toMatchObject({
      code: 'OPEN_ROOM_LIMIT_REACHED',
    });
    repository.setStatus(ids[0] as RoomId, 'CLOSED');
    expect((await creation.createRoom(ADMIN, input())).ok).toBe(true);
  });

  it('refuses the 11th creation in an hour, even when the rooms were archived, and says when to retry', async () => {
    const { creation, repository, advance } = timed();
    for (let i = 0; i < MAX_ROOM_CREATIONS_PER_WINDOW; i++) {
      const result = await creation.createRoom(ADMIN, input());
      if (!result.ok) throw new Error(`creation ${String(i + 1)} refused: ${result.code}`);
      repository.setStatus(result.room.id, 'ARCHIVED');
      advance(60_000);
    }
    const refused = await creation.createRoom(ADMIN, input());
    expect(refused).toEqual({
      ok: false,
      code: 'ROOM_CREATION_LIMIT_REACHED',
      // The first creation was 10 minutes ago, so it leaves the window in 50 minutes.
      retryAfterMs: 50 * 60_000,
    });
    advance(50 * 60_000);
    expect((await creation.createRoom(ADMIN, input())).ok).toBe(true);
  });

  it('keeps the limits per user', async () => {
    const { creation } = timed();
    for (let i = 0; i < MAX_OPEN_ROOMS_PER_USER; i++) await creation.createRoom(ADMIN, input());
    expect((await creation.createRoom(OTHER, input())).ok).toBe(true);
  });

  it('does not let concurrent creations pass the limit together', async () => {
    const { creation, repository } = timed();
    const results = await Promise.all(
      Array.from({ length: MAX_OPEN_ROOMS_PER_USER + 3 }, () =>
        creation.createRoom(ADMIN, input()),
      ),
    );
    expect(results.filter((result) => result.ok)).toHaveLength(MAX_OPEN_ROOMS_PER_USER);
    expect(repository.rooms.size).toBe(MAX_OPEN_ROOMS_PER_USER);
  });

  it('validates the request before spending a creation', async () => {
    const { creation } = timed();
    expect(await creation.createRoom(ADMIN, input({ experienceKey: 'vuoo.unknown' }))).toEqual({
      ok: false,
      code: 'INVALID_MESSAGE',
    });
  });
});
