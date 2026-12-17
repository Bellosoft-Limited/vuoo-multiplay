import {
  DEFAULT_MAX_PARTICIPANTS,
  DEFAULT_ROOM_VISIBILITY,
  PUBLIC_CODE_PATTERN,
  ROOM_VISIBILITIES,
} from '@vuoo/domain';
import { z } from 'zod';

import {
  catalogVisibilitySchema,
  experienceCatalogSchema,
  experienceKeySchema,
  experiencePresentationSchema,
  hostActionSchema,
  roomHostActionSchema,
} from '../experience/manifest.js';
import { DEFAULT_LOCALE, localeSchema } from '../locale.js';
import {
  experienceStatusSchema,
  idSchema,
  isoDateTimeSchema,
  roomStatusSchema,
} from '../realtime/common.js';

/** Who can find the room without its link, QR Code or code (ADR-0006). */
export const roomVisibilitySchema = z.enum(ROOM_VISIBILITIES);

/**
 * Room creation. The experience is chosen here and does not change afterwards (ADR-0006);
 * `experienceConfig` is validated on the server by the experience `configurationSchema`.
 * The room owner comes from the session, never from the body. `locale` is the room locale (ADR-0011): the
 * creating UI sends its own UI locale; it is never inferred later from participants. It defaults to `en-GB`
 * for clients that do not send it, and the server refuses (`LOCALE_NOT_SUPPORTED`) an experience whose manifest
 * does not list it.
 */
export const createRoomRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  experienceKey: experienceKeySchema,
  experienceConfig: z.record(z.string(), z.unknown()).default({}),
  locale: localeSchema.default(DEFAULT_LOCALE),
  // The MVP is validated for up to 100 participants per room (ADR-0006).
  maxParticipants: z.int().min(1).max(DEFAULT_MAX_PARTICIPANTS).default(DEFAULT_MAX_PARTICIPANTS),
  /** `private` unless the host chooses otherwise (ADR-0006): a room is never listed by accident. */
  visibility: roomVisibilitySchema.default(DEFAULT_ROOM_VISIBILITY),
});
export type CreateRoomRequest = z.infer<typeof createRoomRequestSchema>;

/** `PATCH /api/v1/admin/rooms/{roomId}`: the only field the owner may change is the visibility. */
export const updateRoomRequestSchema = z.strictObject({
  visibility: roomVisibilitySchema,
});
export type UpdateRoomRequest = z.infer<typeof updateRoomRequestSchema>;

/**
 * Experiences available to create a room. `configurationSchema` describes the configuration as JSON
 * Schema 2020-12 (ADR-0009), only so the Admin can build the form: the server is the one that validates.
 */
export const experienceListResponseSchema = z.object({
  experiences: z.array(
    z.object({
      key: experienceKeySchema,
      name: z.string(),
      /** Keys of the manifest `catalog`, never text: the Admin resolves them with the experience catalogs. */
      titleKey: experienceCatalogSchema.shape.title,
      descriptionKey: experienceCatalogSchema.shape.description,
      /** Locales the experience supports (manifest `locales`); the Admin offers only these for the room. */
      locales: z.array(localeSchema).min(1),
      /**
       * Players the game takes (manifest `catalog.players`). With a fixed number (`min` equal to `max`) the Admin asks
       * for no participant limit and creates the room with that number.
       */
      players: experienceCatalogSchema.shape.players,
      /** How the game is played (ADR-0008) and the creator's screen (ADR-0008). */
      presentation: experiencePresentationSchema,
      /** Host actions for the room settings (ADR-0008); empty when the game declares none. */
      hostActions: z.array(hostActionSchema),
      configurationSchema: z.record(z.string(), z.unknown()),
    }),
  ),
});
export type ExperienceListResponse = z.infer<typeof experienceListResponseSchema>;
export type ExperienceSummary = ExperienceListResponse['experiences'][number];

/**
 * The host actions of one room (`GET /api/v1/admin/rooms/:roomId/host-actions`, ADR-0020): the game's `hostActions`,
 * each with a choice carrying the options of this room's configuration. An action with a choice and no options is
 * left out.
 */
export const roomHostActionsResponseSchema = z.object({
  hostActions: z.array(roomHostActionSchema),
});
export type RoomHostActionsResponse = z.infer<typeof roomHostActionsResponseSchema>;

// Rooms in the administrative API (docs/domain-model.md §3.2). Routes under /api/v1/admin/rooms.

export const roomSummarySchema = z.object({
  id: idSchema,
  /** `null` in an ARCHIVED room: the code is released and may already belong to another room (ADR-0006). */
  publicCode: z.string().regex(PUBLIC_CODE_PATTERN).nullable(),
  name: z.string(),
  status: roomStatusSchema,
  experienceKey: z.string(),
  /** Room locale (ADR-0011): Display and Controller render in it. */
  locale: localeSchema,
  maxParticipants: z.number().int().positive(),
  visibility: roomVisibilitySchema,
  createdAt: isoDateTimeSchema,
});
export type RoomSummary = z.infer<typeof roomSummarySchema>;

export const roomListResponseSchema = z.object({
  rooms: z.array(roomSummarySchema),
});
export type RoomListResponse = z.infer<typeof roomListResponseSchema>;

export const roomSessionStatusSchema = z.enum(['CREATED', 'ACTIVE', 'CLOSING', 'CLOSED']);

/** docs/domain-model.md §3.3 */
export const roomSessionSummarySchema = z.object({
  id: idSchema,
  sequenceNumber: z.number().int().positive(),
  status: roomSessionStatusSchema,
  openedAt: isoDateTimeSchema.nullable(),
});
export type RoomSessionSummary = z.infer<typeof roomSessionSummarySchema>;

/**
 * Display credential (docs/realtime-protocol.md §6.2), read-only and valid while the session is active. Since it is
 * issued only by the pairing exchange (`POST /api/v1/display/pair`) and appears only in that response; never in a
 * URL, listing or log.
 */
export const displayCredentialSchema = z.object({
  credential: z.string().min(32),
});

/** Close and archive. */
export const roomOperationResponseSchema = z.object({
  room: roomSummarySchema,
});
export type RoomOperationResponse = z.infer<typeof roomOperationResponseSchema>;

/** Open and restart: the new session. The Display is paired afterwards, with a pairing code (ADR-0008). */
export const roomSessionStartedResponseSchema = z.object({
  room: roomSummarySchema,
  session: roomSessionSummarySchema,
});
export type RoomSessionStartedResponse = z.infer<typeof roomSessionStartedResponseSchema>;

/**
 * Display pairing code (ADR-0008): `POST /api/v1/admin/rooms/{roomId}/pairing-code`, without a body. It is
 * 6 characters of the public code alphabet (ADR-0006), single use and short lived, and appears only in this response.
 */
export const displayPairingCodeResponseSchema = z.strictObject({
  code: z.string().regex(PUBLIC_CODE_PATTERN),
  expiresAt: isoDateTimeSchema,
});
export type DisplayPairingCodeResponse = z.infer<typeof displayPairingCodeResponseSchema>;

/** Accepts the code typed in lowercase, with spaces or with a hyphen (`abc-234`), as shown to the host. */
export const pairingCodeInputSchema = z
  .string()
  .max(32)
  .transform((value) => value.replace(/[\s-]/g, '').toUpperCase())
  .pipe(z.string().regex(PUBLIC_CODE_PATTERN));

/** `POST /api/v1/display/pair`: the big screen exchanges the code for its credential. Public, rate limited. */
export const displayPairRequestSchema = z.strictObject({ code: pairingCodeInputSchema });
export type DisplayPairRequest = z.infer<typeof displayPairRequestSchema>;

export const displayPairResponseSchema = displayCredentialSchema;
export type DisplayPairResponse = z.infer<typeof displayPairResponseSchema>;

/**
 * Lifecycle of the experience of the active session (ADR-0008): `POST .../experience/{start,pause,resume,stop}`,
 * without a body. The response carries the key and the state of the instance after the operation.
 */
export const EXPERIENCE_ACTIONS = ['start', 'pause', 'resume', 'stop'] as const;
export type ExperienceAction = (typeof EXPERIENCE_ACTIONS)[number];
export const experienceControlResponseSchema = z.object({
  experience: z.object({ key: z.string(), status: experienceStatusSchema }),
});
export type ExperienceControlResponse = z.infer<typeof experienceControlResponseSchema>;

/**
 * Admin credential for realtime (ADR-0004): short-lived, single-use, bound to the
 * owning administrator and to the active session. It travels only in the response body and then in `connection.authenticate`.
 */
export const adminRealtimeCredentialResponseSchema = z.strictObject({
  credential: z.string().min(32),
  expiresAt: isoDateTimeSchema,
});
export type AdminRealtimeCredentialResponse = z.infer<typeof adminRealtimeCredentialResponseSchema>;

/** Public entry URL. The QR Code is generated by the Admin from it and does not contain a credential. */
export const roomJoinLinkResponseSchema = z.object({
  publicCode: z.string().regex(PUBLIC_CODE_PATTERN),
  joinUrl: z.url(),
});
export type RoomJoinLinkResponse = z.infer<typeof roomJoinLinkResponseSchema>;

// Public catalog (ADR-0006). Unauthenticated routes under /api/v1/catalog: nothing here identifies the
// owner of a room or a participant.

/**
 * An experience of the catalog. `titleKey` and `descriptionKey` are keys of the experience catalogs, resolved by
 * the web app in its UI locale; `name` is the proper noun to show while the catalog loads or when a key is missing.
 */
export const catalogExperienceSchema = z.strictObject({
  key: experienceKeySchema,
  name: z.string(),
  titleKey: experienceCatalogSchema.shape.title,
  descriptionKey: experienceCatalogSchema.shape.description,
  icon: experienceCatalogSchema.shape.icon,
  players: experienceCatalogSchema.shape.players,
  /** Locales the experience supports: the web app explains why a room cannot be created in another one. */
  locales: z.array(localeSchema).min(1),
  /** `hidden` only reaches operators (ADR-0005). */
  visibility: catalogVisibilitySchema,
});
export type CatalogExperience = z.infer<typeof catalogExperienceSchema>;

export const catalogExperiencesResponseSchema = z.strictObject({
  experiences: z.array(catalogExperienceSchema),
});
export type CatalogExperiencesResponse = z.infer<typeof catalogExperiencesResponseSchema>;

/** A public room with an active session (ADR-0006). The public code is not a credential (ADR-0006). */
export const catalogRoomSchema = z.strictObject({
  name: z.string(),
  publicCode: z.string().regex(PUBLIC_CODE_PATTERN),
  participantCount: z.int().min(0),
  maxParticipants: z.int().positive(),
  locale: localeSchema,
  /** Whether joining is accepted right now: whether a seat is free (ADR-0008). */
  joinable: z.boolean(),
});
export type CatalogRoom = z.infer<typeof catalogRoomSchema>;

export const catalogRoomsResponseSchema = z.strictObject({
  rooms: z.array(catalogRoomSchema),
});
export type CatalogRoomsResponse = z.infer<typeof catalogRoomsResponseSchema>;
