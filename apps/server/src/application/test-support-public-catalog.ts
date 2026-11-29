import type { PublicRoomRow, PublicRoomStore } from './public-catalog.js';
import type { InMemoryRoomLifecycleStore } from './test-support-room-lifecycle.js';

/** In-memory public room list over the same room and participant state, with the same filters as PostgreSQL. */
export class InMemoryPublicRoomStore implements PublicRoomStore {
  private readonly lifecycle: InMemoryRoomLifecycleStore;

  constructor(lifecycle: InMemoryRoomLifecycleStore) {
    this.lifecycle = lifecycle;
  }

  listPublicRooms(experienceKey: string, resumeCutoff: Date, limit: number) {
    const rows: (PublicRoomRow & { createdAt: Date; id: string })[] = [];
    for (const room of this.lifecycle.roomRepository.rooms.values()) {
      if (
        room.experienceKey !== experienceKey ||
        room.visibility !== 'public' ||
        room.status !== 'OPEN'
      ) {
        continue;
      }
      const session = this.lifecycle.sessionsOf(room.id).find((s) => s.status === 'ACTIVE');
      if (!session) continue;
      const participantCount = [...this.lifecycle.participants.values()].filter(
        (p) =>
          p.roomSessionId === session.id &&
          !(
            p.status === 'DISCONNECTED' &&
            p.lastSeenAt != null &&
            p.lastSeenAt.getTime() <= resumeCutoff.getTime()
          ),
      ).length;
      rows.push({
        id: room.id,
        createdAt: room.createdAt,
        name: room.name,
        publicCode: room.publicCode,
        locale: room.locale,
        maxParticipants: room.maxParticipants,
        participantCount,
        roomSessionId: session.id,
      });
    }
    rows.sort(
      (a, b) =>
        b.createdAt.getTime() - a.createdAt.getTime() || (b.id < a.id ? -1 : b.id > a.id ? 1 : 0),
    );
    return Promise.resolve(
      rows
        .slice(0, limit)
        .map(({ name, publicCode, locale, maxParticipants, participantCount, roomSessionId }) => ({
          name,
          publicCode,
          locale,
          maxParticipants,
          participantCount,
          roomSessionId,
        })),
    );
  }
}
