import {
  countsTowardsRoomLimit,
  type RoomId,
  type RoomStatus,
  type RoomVisibility,
  type UserId,
} from '@vuoo/domain';

import type { NewRoom, RoomCreationUnit, RoomRecord, RoomRepository } from './rooms.js';

/** In-memory room repository with the same semantics as PostgreSQL (ADR-0003, ADR-0006). */
export class InMemoryRoomRepository implements RoomRepository {
  readonly rooms = new Map<string, RoomRecord>();
  private readonly creationLocks = new Map<string, Promise<unknown>>();

  insertRoom(room: NewRoom) {
    const taken = [...this.rooms.values()].some(
      (existing) => existing.publicCode === room.publicCode && existing.status !== 'ARCHIVED',
    );
    if (taken) return Promise.resolve('PUBLIC_CODE_TAKEN' as const);
    this.rooms.set(room.id, { ...room, status: 'DRAFT', updatedAt: room.createdAt });
    return Promise.resolve('CREATED' as const);
  }

  /** Per-user lock like the `FOR UPDATE` of PostgreSQL; there is no rollback, and tests do not need one. */
  async inCreationTransaction<T>(
    userId: UserId,
    work: (unit: RoomCreationUnit) => Promise<T>,
  ): Promise<T> {
    const previous = this.creationLocks.get(userId) ?? Promise.resolve();
    const unit: RoomCreationUnit = {
      countOpenRooms: () =>
        Promise.resolve(
          [...this.rooms.values()].filter(
            (room) => room.createdBy === userId && countsTowardsRoomLimit(room.status),
          ).length,
        ),
      creationsSince: (since) =>
        Promise.resolve(
          [...this.rooms.values()]
            .filter((room) => room.createdBy === userId && room.createdAt > since)
            .map((room) => room.createdAt)
            .sort((a, b) => a.getTime() - b.getTime()),
        ),
      insertRoom: (room) => this.insertRoom(room),
    };
    const run = previous.then(() => work(unit));
    this.creationLocks.set(
      userId,
      run.catch(() => undefined),
    );
    return run;
  }

  updateRoomVisibility(
    administratorId: UserId,
    roomId: RoomId,
    visibility: RoomVisibility,
    at: Date,
  ) {
    const room = this.rooms.get(roomId);
    if (room?.createdBy !== administratorId || room.status === 'ARCHIVED') {
      return Promise.resolve(undefined);
    }
    room.visibility = visibility;
    room.updatedAt = at;
    return Promise.resolve(room);
  }

  findRoomForAdministrator(administratorId: UserId, roomId: RoomId) {
    const room = this.rooms.get(roomId);
    return Promise.resolve(room?.createdBy === administratorId ? room : undefined);
  }

  listRoomsForAdministrator(administratorId: UserId) {
    return Promise.resolve(
      [...this.rooms.values()]
        .filter((room) => room.createdBy === administratorId)
        .sort(
          (a, b) =>
            b.createdAt.getTime() - a.createdAt.getTime() ||
            (b.id < a.id ? -1 : b.id > a.id ? 1 : 0),
        ),
    );
  }

  /** Test shortcut to change the state without the use cases. */
  setStatus(roomId: RoomId, status: RoomStatus): void {
    const room = this.rooms.get(roomId);
    if (room) room.status = status;
  }
}

/** Valid room for tests; override the fields needed. */
export function newRoom(overrides: Partial<NewRoom> & Pick<NewRoom, 'id' | 'createdBy'>): NewRoom {
  return {
    publicCode: 'ABC234',
    name: 'Test room',
    // Not a registered key: repository and lifecycle tests do not depend on a game.
    experienceKey: 'vuoo.sample',
    experienceConfig: {},
    locale: 'en-GB',
    maxParticipants: 100,
    visibility: 'private',
    createdAt: new Date('2026-11-06T10:00:00Z'),
    ...overrides,
  };
}
