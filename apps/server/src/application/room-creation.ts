import type { CreateRoomRequest } from '@vuoo/contracts';
import {
  checkRoomCreationLimits,
  MAX_OPEN_ROOMS_PER_USER,
  MAX_ROOM_CREATIONS_PER_WINDOW,
  ROOM_CREATION_WINDOW_MS,
  roomCreationWindowStart,
  type RoomId,
  type UserId,
} from '@vuoo/domain';
import { validateExperienceConfig, type ExperienceRegistry } from '@vuoo/experience-sdk';

import type { NewRoom, RoomRecord, RoomRepository } from './rooms.js';

// Room creation (ADR-0003, ADR-0006) under the per-user limits (ADR-0006).

/** With 31^6 possible codes, consecutive collisions indicate a failure, not bad luck. */
const MAX_PUBLIC_CODE_ATTEMPTS = 5;

export interface RoomCreationDependencies {
  repository: Pick<RoomRepository, 'inCreationTransaction'>;
  experiences: ExperienceRegistry;
  generateId: () => string;
  generatePublicCode: () => string;
  now: () => Date;
  /**
   * Per-user limits (ADR-0006). The default is the domain constants; only the E2E server raises them, because every
   * Playwright flow signs in as the same operator.
   */
  limits?: RoomCreationLimits;
}

export interface RoomCreationLimits {
  maxOpenRooms: number;
  maxCreations: number;
  windowMs: number;
}

export const DEFAULT_ROOM_CREATION_LIMITS: RoomCreationLimits = {
  maxOpenRooms: MAX_OPEN_ROOMS_PER_USER,
  maxCreations: MAX_ROOM_CREATIONS_PER_WINDOW,
  windowMs: ROOM_CREATION_WINDOW_MS,
};

export type CreateRoomResult =
  | { ok: true; room: RoomRecord }
  | { ok: false; code: 'INVALID_MESSAGE' }
  | { ok: false; code: 'LOCALE_NOT_SUPPORTED' }
  | { ok: false; code: 'INVALID_CONFIGURATION'; fields: string[] }
  | { ok: false; code: 'OPEN_ROOM_LIMIT_REACHED' }
  | { ok: false; code: 'ROOM_CREATION_LIMIT_REACHED'; retryAfterMs: number };

export function createRoomCreation(deps: RoomCreationDependencies) {
  const limitValues = deps.limits ?? DEFAULT_ROOM_CREATION_LIMITS;
  return {
    async createRoom(administratorId: UserId, input: CreateRoomRequest): Promise<CreateRoomResult> {
      const experience = deps.experiences.get(input.experienceKey);
      if (!experience) return { ok: false, code: 'INVALID_MESSAGE' };
      // A room never starts in a language its experience cannot render (ADR-0011).
      if (!experience.manifest.locales.includes(input.locale)) {
        return { ok: false, code: 'LOCALE_NOT_SUPPORTED' };
      }

      const config = validateExperienceConfig(experience, input.experienceConfig);
      if (!config.ok) return { ok: false, code: config.code, fields: config.fields };

      const createdAt = deps.now();
      const base = {
        id: deps.generateId() as RoomId,
        name: input.name,
        createdBy: administratorId,
        experienceKey: input.experienceKey,
        experienceConfig: config.config,
        locale: input.locale,
        maxParticipants: input.maxParticipants,
        visibility: input.visibility,
        createdAt,
      };
      return deps.repository.inCreationTransaction<CreateRoomResult>(
        administratorId,
        async (unit) => {
          const limits = checkRoomCreationLimits(
            {
              openRooms: await unit.countOpenRooms(),
              recentCreations: await unit.creationsSince(
                roomCreationWindowStart(createdAt, limitValues.windowMs),
              ),
              now: createdAt,
            },
            limitValues,
          );
          if (!limits.ok) return limits;
          for (let attempt = 0; attempt < MAX_PUBLIC_CODE_ATTEMPTS; attempt++) {
            const room: NewRoom = { ...base, publicCode: deps.generatePublicCode() };
            if ((await unit.insertRoom(room)) === 'CREATED') {
              return { ok: true, room: { ...room, status: 'DRAFT', updatedAt: createdAt } };
            }
          }
          throw new Error('Could not generate a free public code');
        },
      );
    },
  };
}

export type RoomCreation = ReturnType<typeof createRoomCreation>;
