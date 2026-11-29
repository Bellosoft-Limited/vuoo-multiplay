import type { Locale } from '@vuoo/contracts';
import {
  roomAcceptsVisibilityChange,
  type RoomId,
  type RoomStatus,
  type RoomVisibility,
  type UserId,
} from '@vuoo/domain';

// Rooms (docs/domain-model.md §3.2). Every read is filtered by the owning administrator (ADR-0003).

export interface RoomRecord {
  id: RoomId;
  publicCode: string;
  name: string;
  status: RoomStatus;
  createdBy: UserId;
  experienceKey: string;
  experienceConfig: Record<string, unknown>;
  /** Chosen at creation and fixed afterwards (ADR-0011); never inferred from participants. */
  locale: Locale;
  maxParticipants: number;
  /** Public rooms appear in the catalog while they have an active session (ADR-0006); private ones never do. */
  visibility: RoomVisibility;
  createdAt: Date;
  updatedAt: Date;
}

export type NewRoom = Omit<RoomRecord, 'status' | 'updatedAt'>;

/**
 * Operations inside the creation transaction of one user (ADR-0006). The transaction holds a lock on the user, so two
 * concurrent creations cannot both pass the limits.
 */
export interface RoomCreationUnit {
  /** The user's rooms that count against the limit: drafts and open rooms (ADR-0006). */
  countOpenRooms(): Promise<number>;
  /** Creation instants of the user's rooms strictly after `since`, oldest first, archived rooms included. */
  creationsSince(since: Date): Promise<Date[]>;
  /** `PUBLIC_CODE_TAKEN` when the code is already in use by a non-archived room (ADR-0006). */
  insertRoom(room: NewRoom): Promise<'CREATED' | 'PUBLIC_CODE_TAKEN'>;
}

export interface RoomRepository {
  /**
   * Primitive insert without the creation limits: only fixtures use it. Use cases create rooms through
   * `inCreationTransaction`. `PUBLIC_CODE_TAKEN` when the code is already in use by a non-archived room (ADR-0006).
   */
  insertRoom(room: NewRoom): Promise<'CREATED' | 'PUBLIC_CODE_TAKEN'>;
  /** Runs `work` in a transaction that serialises the creations of `userId` (ADR-0006). A failure rolls back. */
  inCreationTransaction<T>(
    userId: UserId,
    work: (unit: RoomCreationUnit) => Promise<T>,
  ): Promise<T>;
  /**
   * Sets the visibility of a room of `administratorId` that is not archived and returns it; `undefined` when
   * there is no such room (nonexistent, another user's or archived).
   */
  updateRoomVisibility(
    administratorId: UserId,
    roomId: RoomId,
    visibility: RoomVisibility,
    at: Date,
  ): Promise<RoomRecord | undefined>;
  /** A room of another administrator is indistinguishable from a non-existent room (ADR-0003). */
  findRoomForAdministrator(
    administratorId: UserId,
    roomId: RoomId,
  ): Promise<RoomRecord | undefined>;
  /** Mais recentes primeiro. */
  listRoomsForAdministrator(administratorId: UserId): Promise<RoomRecord[]>;
}

export type SetVisibilityResult =
  | { ok: true; room: RoomRecord }
  | { ok: false; code: 'ROOM_NOT_FOUND' | 'INVALID_STATE_TRANSITION' };

export type GetRoomResult = { ok: true; room: RoomRecord } | { ok: false; code: 'ROOM_NOT_FOUND' };

/** Room queries for the authenticated administrator (ADR-0003). */
export function createRoomQueries(repository: RoomRepository, now: () => Date = () => new Date()) {
  return {
    async getRoom(administratorId: UserId, roomId: RoomId): Promise<GetRoomResult> {
      const room = await repository.findRoomForAdministrator(administratorId, roomId);
      return room ? { ok: true, room } : { ok: false, code: 'ROOM_NOT_FOUND' };
    },

    listRooms(administratorId: UserId): Promise<RoomRecord[]> {
      return repository.listRoomsForAdministrator(administratorId);
    },

    /**
     * The owner makes a room public or private while it is not archived (ADR-0006). `INVALID_STATE_TRANSITION`
     * for an archived room, whose code is released (ADR-0006).
     */
    async setVisibility(
      administratorId: UserId,
      roomId: RoomId,
      visibility: RoomVisibility,
    ): Promise<SetVisibilityResult> {
      const room = await repository.findRoomForAdministrator(administratorId, roomId);
      if (!room) return { ok: false, code: 'ROOM_NOT_FOUND' };
      if (!roomAcceptsVisibilityChange(room.status)) {
        return { ok: false, code: 'INVALID_STATE_TRANSITION' };
      }
      const updated = await repository.updateRoomVisibility(
        administratorId,
        roomId,
        visibility,
        now(),
      );
      // Archived between the read and the update: the guard in the update refused it.
      return updated
        ? { ok: true, room: updated }
        : { ok: false, code: 'INVALID_STATE_TRANSITION' };
    },
  };
}

export type RoomQueries = ReturnType<typeof createRoomQueries>;
