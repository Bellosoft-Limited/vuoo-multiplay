import type { RoomId, UserId } from '@vuoo/domain';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createRoomCreation } from '../application/room-creation.js';
import type { NewRoom } from '../application/rooms.js';
import { newRoom } from '../application/test-support-rooms.js';
import { experienceRegistry } from '../experiences.js';
import { generatePublicCode } from '../security/public-code.js';
import { createDatabase } from './database.js';
import { createRoomRepository } from './room-repository.js';
import { rooms, users } from './schema.js';
import { uuidv7 } from './uuid-v7.js';

// Integration: runs when DATABASE_URL points to a PostgreSQL with the migrations applied (0008_room_visibility).
const databaseUrl = process.env['DATABASE_URL'];

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
function randomCode(): string {
  return Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * 31)]).join('');
}

describe.skipIf(!databaseUrl)('room visibility and creation limits (integration)', () => {
  const database = createDatabase(databaseUrl ?? '', () => {});
  const repository = createRoomRepository(database);
  const owner = uuidv7() as UserId;
  const other = uuidv7() as UserId;
  const limited = uuidv7() as UserId;
  const created: string[] = [];

  beforeAll(async () => {
    await database.db.insert(users).values([
      { id: owner, displayName: 'Owner' },
      { id: other, displayName: 'Other' },
      { id: limited, displayName: 'Limited' },
    ]);
  });

  afterAll(async () => {
    await database.db.delete(rooms).where(inArray(rooms.createdBy, [owner, other, limited]));
    await database.db.delete(users).where(inArray(users.id, [owner, other, limited]));
    await database.close();
  });

  async function insert(createdBy: UserId, overrides: Partial<NewRoom> = {}) {
    const id = uuidv7() as RoomId;
    created.push(id);
    const result = await repository.insertRoom(
      newRoom({ id, createdBy, publicCode: randomCode(), ...overrides }),
    );
    return { id, result };
  }

  it('stores the visibility and reads it back; a row without one is private', async () => {
    const { id } = await insert(owner, { visibility: 'public' });
    expect(await repository.findRoomForAdministrator(owner, id)).toMatchObject({
      visibility: 'public',
    });

    const bare = uuidv7() as RoomId;
    await database.db.insert(rooms).values({
      id: bare,
      publicCode: randomCode(),
      name: 'x',
      createdBy: owner,
      experienceKey: 'vuoo.sample',
      experienceConfig: {},
    });
    expect(await repository.findRoomForAdministrator(owner, bare)).toMatchObject({
      visibility: 'private',
    });
  });

  it('rejects a visibility outside public and private', async () => {
    await expect(
      database.db.insert(rooms).values({
        id: uuidv7(),
        publicCode: randomCode(),
        name: 'x',
        createdBy: owner,
        experienceKey: 'vuoo.sample',
        experienceConfig: {},
        visibility: 'unlisted',
      }),
    ).rejects.toThrow();
  });

  it('creates the partial listing index', async () => {
    const result = await database.db.execute<{ indexdef: string }>(
      sql`SELECT indexdef FROM pg_indexes WHERE indexname = 'rooms_public_listing_idx'`,
    );
    expect(result.rows[0]?.indexdef).toContain("visibility = 'public'");
    expect(result.rows[0]?.indexdef).toContain("status = 'OPEN'");
  });

  describe('updateRoomVisibility', () => {
    it('changes the visibility of a room of the user and refreshes updated_at', async () => {
      const { id } = await insert(owner);
      const at = new Date('2026-11-28T12:00:00Z');
      const updated = await repository.updateRoomVisibility(owner, id, 'public', at);
      expect(updated).toMatchObject({ id, visibility: 'public', updatedAt: at });
      expect(await repository.findRoomForAdministrator(owner, id)).toMatchObject({
        visibility: 'public',
      });
    });

    it('does not touch the room of another user (ADR-0003)', async () => {
      const { id } = await insert(owner);
      expect(
        await repository.updateRoomVisibility(other, id, 'public', new Date()),
      ).toBeUndefined();
      expect(await repository.findRoomForAdministrator(owner, id)).toMatchObject({
        visibility: 'private',
      });
    });

    it('does not change an archived room', async () => {
      const { id } = await insert(owner);
      await database.db.update(rooms).set({ status: 'ARCHIVED' }).where(eq(rooms.id, id));
      expect(
        await repository.updateRoomVisibility(owner, id, 'public', new Date()),
      ).toBeUndefined();
      expect(await repository.findRoomForAdministrator(owner, id)).toMatchObject({
        visibility: 'private',
      });
    });
  });

  describe('inCreationTransaction', () => {
    it('counts the non-archived rooms and the creations since an instant, oldest first', async () => {
      const user = other;
      const old = await insert(user, { createdAt: new Date('2026-01-01T00:00:00Z') });
      await insert(user, { createdAt: new Date('2026-06-02T00:00:00Z') });
      await insert(user, { createdAt: new Date('2026-06-01T00:00:00Z') });
      await database.db.update(rooms).set({ status: 'ARCHIVED' }).where(eq(rooms.id, old.id));

      await repository.inCreationTransaction(user, async (unit) => {
        expect(await unit.countOpenRooms()).toBeGreaterThanOrEqual(2);
        const since = await unit.creationsSince(new Date('2026-05-01T00:00:00Z'));
        expect(since.slice(-2).map((date) => date.toISOString())).toEqual([
          '2026-06-01T00:00:00.000Z',
          '2026-06-02T00:00:00.000Z',
        ]);
        // The archived room still counts as a creation, never as an open room.
        expect(
          (await unit.creationsSince(new Date('2025-12-31T00:00:00Z'))).map((d) => d.toISOString()),
        ).toContain('2026-01-01T00:00:00.000Z');
      });
    });

    it('reports a taken public code without aborting the transaction', async () => {
      const first = await insert(limited);
      const code = (await repository.findRoomForAdministrator(limited, first.id))?.publicCode ?? '';
      await repository.inCreationTransaction(limited, async (unit) => {
        const id = uuidv7() as RoomId;
        created.push(id);
        expect(await unit.insertRoom(newRoom({ id, createdBy: limited, publicCode: code }))).toBe(
          'PUBLIC_CODE_TAKEN',
        );
        // The same transaction keeps working after the unique violation (savepoint).
        const retry = uuidv7() as RoomId;
        created.push(retry);
        expect(
          await unit.insertRoom(
            newRoom({ id: retry, createdBy: limited, publicCode: randomCode() }),
          ),
        ).toBe('CREATED');
      });
    });

    it('rolls back every insert when the work fails', async () => {
      const id = uuidv7() as RoomId;
      await expect(
        repository.inCreationTransaction(limited, async (unit) => {
          await unit.insertRoom(newRoom({ id, createdBy: limited, publicCode: randomCode() }));
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      expect(await repository.findRoomForAdministrator(limited, id)).toBeUndefined();
    });

    it('serialises concurrent creations of the same user, so the limit holds (ADR-0006)', async () => {
      const racer = uuidv7() as UserId;
      await database.db.insert(users).values({ id: racer, displayName: 'Racer' });
      try {
        const creation = createRoomCreation({
          repository,
          experiences: experienceRegistry,
          generateId: () => uuidv7(),
          generatePublicCode,
          now: () => new Date(),
        });
        const results = await Promise.all(
          Array.from({ length: 8 }, () =>
            creation.createRoom(racer, {
              name: 'Race',
              experienceKey: 'vuoo.typeshot',
              experienceConfig: {},
              locale: 'pt-BR',
              maxParticipants: 100,
              visibility: 'private',
            }),
          ),
        );
        expect(results.filter((result) => result.ok)).toHaveLength(3);
        expect(
          results.filter((result) => !result.ok && result.code === 'OPEN_ROOM_LIMIT_REACHED'),
        ).toHaveLength(5);
      } finally {
        await database.db.delete(rooms).where(eq(rooms.createdBy, racer));
        await database.db.delete(users).where(eq(users.id, racer));
      }
    });
  });
});
