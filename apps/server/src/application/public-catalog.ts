import {
  joinRefusal,
  seatLimit,
  type CatalogExperience,
  type CatalogRoom,
  type CatalogRoomsResponse,
  type ExperienceManifest,
  type Locale,
} from '@vuoo/contracts';
import {
  PARTICIPANT_RESUME_WINDOW_MS,
  participantResumeCutoff,
  type RoomSessionId,
} from '@vuoo/domain';
import type { ExperienceRegistry } from '@vuoo/experience-sdk';

// Public catalog (ADR-0006): the experiences people can pick and the public rooms of one of them.
// Nothing here names the owner of a room or a participant.

/** A public room as the store reads it: only what the list shows, never the owner. */
export interface PublicRoomRow {
  name: string;
  publicCode: string;
  locale: Locale;
  maxParticipants: number;
  /** Participants that occupy a seat (docs/domain-model.md §7), the same count the join uses. */
  participantCount: number;
  /** The ACTIVE session, to read the run state of its experience; never part of the payload. */
  roomSessionId: RoomSessionId;
}

export interface PublicRoomStore {
  /**
   * Public rooms of the experience whose room is OPEN with an ACTIVE session, most recent first, at most `limit`.
   * The only room read without an owner filter besides the expiry process (ADR-0006): it is limited to
   * `visibility = 'public'` and selects no owner column. `resumeCutoff` decides which disconnected participants
   * still hold a seat (ADR-0010).
   */
  listPublicRooms(
    experienceKey: string,
    resumeCutoff: Date,
    limit: number,
  ): Promise<PublicRoomRow[]>;
}

/** Upper bound of a list: the page has no pagination, and a list this long is already unreadable. */
export const PUBLIC_ROOM_LIST_LIMIT = 100;

/** Who is asking; operators also see the experiences hidden from the menu (ADR-0005). */
export interface CatalogViewer {
  isOperator: boolean;
}

export const ANONYMOUS_VIEWER: CatalogViewer = { isOperator: false };

export type PublicRoomsResult =
  { ok: true; rooms: CatalogRoomsResponse['rooms'] } | { ok: false; code: 'EXPERIENCE_NOT_FOUND' };

/** Facts that decide whether a person can join a room now. */
export interface JoinabilityInput {
  participantCount: number;
  maxParticipants: number;
  /** Manifest of the room's experience (`players.max`; ADR-0008). */
  manifest: Pick<ExperienceManifest, 'catalog'>;
}

/**
 * Whether the room accepts a new participant right now: a free seat within the room limit and `players.max` (ADR-0008,
 * ADR-0008). The same `joinRefusal` decides the join
 * itself (`participant-join.ts`), so the list never promises a seat that the join refuses.
 */
export function isJoinableNow(input: JoinabilityInput): boolean {
  return (
    joinRefusal({
      participantCount: input.participantCount,
      seatLimit: seatLimit(input.manifest, input.maxParticipants),
    }) === null
  );
}

export interface PublicCatalogDependencies {
  experiences: ExperienceRegistry;
  rooms: PublicRoomStore;
  now: () => Date;
  /** Reconnection window of the participants, the same as the join's (ADR-0010). */
  resumeWindowMs?: number;
}

const isVisibleTo = (manifest: ExperienceManifest, viewer: CatalogViewer): boolean =>
  manifest.catalog.visibility === 'listed' || viewer.isOperator;

const toCatalogExperience = (manifest: ExperienceManifest): CatalogExperience => ({
  key: manifest.key,
  name: manifest.name,
  titleKey: manifest.catalog.title,
  descriptionKey: manifest.catalog.description,
  icon: manifest.catalog.icon,
  players: manifest.catalog.players,
  locales: manifest.locales,
  visibility: manifest.catalog.visibility,
});

export function createPublicCatalog(deps: PublicCatalogDependencies) {
  return {
    /** Listed experiences, by `catalog.order` and then key; hidden ones only for operators. */
    listExperiences(viewer: CatalogViewer = ANONYMOUS_VIEWER): CatalogExperience[] {
      return deps.experiences
        .keys()
        .flatMap((key) => {
          const manifest = deps.experiences.get(key)?.manifest;
          return manifest && isVisibleTo(manifest, viewer) ? [manifest] : [];
        })
        .sort((a, b) => a.catalog.order - b.catalog.order || (a.key < b.key ? -1 : 1))
        .map(toCatalogExperience);
    },

    /**
     * Public rooms of one experience. An experience the viewer cannot see answers like one that does not exist, so
     * the catalog does not reveal the hidden ones.
     */
    async listRooms(
      experienceKey: string,
      viewer: CatalogViewer = ANONYMOUS_VIEWER,
    ): Promise<PublicRoomsResult> {
      const manifest = deps.experiences.get(experienceKey)?.manifest;
      if (!manifest || !isVisibleTo(manifest, viewer)) {
        return { ok: false, code: 'EXPERIENCE_NOT_FOUND' };
      }
      const cutoff = participantResumeCutoff(
        deps.now(),
        deps.resumeWindowMs ?? PARTICIPANT_RESUME_WINDOW_MS,
      );
      const rows = await deps.rooms.listPublicRooms(experienceKey, cutoff, PUBLIC_ROOM_LIST_LIMIT);
      const rooms: CatalogRoom[] = rows.map((row) => ({
        name: row.name,
        publicCode: row.publicCode,
        participantCount: row.participantCount,
        maxParticipants: row.maxParticipants,
        locale: row.locale,
        joinable: isJoinableNow({
          participantCount: row.participantCount,
          maxParticipants: row.maxParticipants,
          manifest,
        }),
      }));
      return { ok: true, rooms };
    },
  };
}

export type PublicCatalog = ReturnType<typeof createPublicCatalog>;
