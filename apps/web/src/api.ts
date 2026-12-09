import {
  adminRealtimeCredentialResponseSchema,
  catalogExperiencesResponseSchema,
  catalogRoomsResponseSchema,
  userSessionResponseSchema,
  displayPairingCodeResponseSchema,
  experienceControlResponseSchema,
  experienceListResponseSchema,
  httpErrorResponseSchema,
  roomHostActionsResponseSchema,
  roomJoinLinkResponseSchema,
  roomListResponseSchema,
  roomOperationResponseSchema,
  roomSessionStartedResponseSchema,
  roomSummarySchema,
  type CatalogExperience,
  type CatalogRoom,
  type LocalSignInRequest,
  type SignInRequest,
  type SignUpRequest,
  type UserSessionResponse,
  type CreateRoomRequest,
  type DisplayPairingCodeResponse,
  type ErrorCode,
  type ExperienceAction,
  type ExperienceControlResponse,
  type ExperienceSummary,
  type RoomHostAction,
  type RoomJoinLinkResponse,
  type RoomOperationResponse,
  type RoomSessionStartedResponse,
  type RoomSummary,
} from '@vuoo/contracts';

import type { AdminTranslator } from './i18n.js';

// Typed fetch wrapper for the API of the web app (docs/stack.md §10.2). Every response goes through the `contracts`
// schema; the session travels only in the HttpOnly cookie, never in a header or URL (ADR-0005).

/** Same origin: Vite (dev and preview) and the production proxy forward `/api` to the server. */
const API_BASE = '/api/v1';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode | 'NETWORK_ERROR' | 'INVALID_RESPONSE',
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

export type RoomAction = 'open' | 'close' | 'restart' | 'archive';

export interface AdminApi {
  getSession(): Promise<UserSessionResponse>;
  /** `local` account (ADR-0005): development, E2E and the fallback when api.ciatec.org is down. */
  login(input: LocalSignInRequest): Promise<UserSessionResponse>;
  /** CIATEC account, relayed by the server (ADR-0005). */
  signIn(input: SignInRequest): Promise<UserSessionResponse>;
  signUp(input: SignUpRequest): Promise<UserSessionResponse>;
  logout(): Promise<void>;
  /** Experiences of the menu (ADR-0006, ADR-0005); operators also get the hidden ones. */
  listCatalogExperiences(): Promise<CatalogExperience[]>;
  /** Public rooms with an active session of one experience (ADR-0006). */
  listCatalogRooms(experienceKey: string): Promise<CatalogRoom[]>;
  listExperiences(): Promise<ExperienceSummary[]>;
  listRooms(): Promise<RoomSummary[]>;
  getRoom(roomId: string): Promise<RoomSummary>;
  createRoom(input: CreateRoomRequest): Promise<RoomSummary>;
  /** Opening and restarting bring the new session; the Display is paired afterwards with a code. */
  runRoomAction(
    roomId: string,
    action: RoomAction,
  ): Promise<RoomOperationResponse | RoomSessionStartedResponse>;
  getJoinLink(roomId: string): Promise<RoomJoinLinkResponse>;
  /** The game's host actions for this room, a list's options included (ADR-0020). */
  getHostActions(roomId: string): Promise<RoomHostAction[]>;
  /** Public or private (ADR-0006). */
  setVisibility(roomId: string, visibility: RoomSummary['visibility']): Promise<RoomSummary>;
  /** One-time code that the big screen exchanges for its credential (ADR-0008); only for an open room. */
  issuePairingCode(roomId: string): Promise<DisplayPairingCodeResponse>;
  /** Single-use credential for one Admin realtime connection (ADR-0004); only while the room is open. */
  issueRealtimeCredential(roomId: string): Promise<string>;
  /** Starts or stops the experience of the active session (ADR-0008). */
  controlExperience(roomId: string, action: ExperienceAction): Promise<ExperienceControlResponse>;
}

/** Only what the wrapper uses from a Zod schema. */
interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export function createAdminApi(fetchImpl: Fetch = (input, init) => fetch(input, init)): AdminApi {
  async function request<T>(
    schema: Schema<T>,
    path: string,
    init: { method?: 'GET' | 'POST' | 'PATCH'; body?: unknown } = {},
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetchImpl(`${API_BASE}${path}`, {
        method: init.method ?? 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: init.body === undefined ? {} : { 'content-type': 'application/json' },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      });
    } catch {
      throw new ApiError(0, 'NETWORK_ERROR');
    }
    const body: unknown =
      response.status === 204 ? undefined : await response.json().catch(() => undefined);
    if (!response.ok) {
      const error = httpErrorResponseSchema.safeParse(body);
      throw new ApiError(response.status, error.success ? error.data.code : 'INTERNAL_ERROR');
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new ApiError(response.status, 'INVALID_RESPONSE');
    return parsed.data;
  }

  const room = (roomId: string) => `/admin/rooms/${encodeURIComponent(roomId)}`;

  return {
    getSession: () => request(userSessionResponseSchema, '/admin/auth/session'),
    login: (input) =>
      request(userSessionResponseSchema, '/admin/auth/login', { method: 'POST', body: input }),
    signIn: (input) =>
      request(userSessionResponseSchema, '/auth/sign-in', { method: 'POST', body: input }),
    signUp: (input) =>
      request(userSessionResponseSchema, '/auth/sign-up', { method: 'POST', body: input }),
    listCatalogExperiences: async () =>
      (await request(catalogExperiencesResponseSchema, '/catalog/experiences')).experiences,
    listCatalogRooms: async (experienceKey) =>
      (
        await request(
          catalogRoomsResponseSchema,
          `/catalog/experiences/${encodeURIComponent(experienceKey)}/rooms`,
        )
      ).rooms,
    async logout() {
      try {
        await fetchImpl(`${API_BASE}/admin/auth/logout`, {
          method: 'POST',
          credentials: 'same-origin',
        });
      } catch {
        throw new ApiError(0, 'NETWORK_ERROR');
      }
    },
    listExperiences: async () =>
      (await request(experienceListResponseSchema, '/admin/experiences')).experiences,
    listRooms: async () => (await request(roomListResponseSchema, '/admin/rooms')).rooms,
    getRoom: (roomId) => request(roomSummarySchema, room(roomId)),
    createRoom: (input) =>
      request(roomSummarySchema, '/admin/rooms', { method: 'POST', body: input }),
    runRoomAction: (roomId, action) =>
      action === 'open' || action === 'restart'
        ? request(roomSessionStartedResponseSchema, `${room(roomId)}/${action}`, { method: 'POST' })
        : request(roomOperationResponseSchema, `${room(roomId)}/${action}`, { method: 'POST' }),
    getJoinLink: (roomId) => request(roomJoinLinkResponseSchema, `${room(roomId)}/join-link`),
    getHostActions: async (roomId) =>
      (await request(roomHostActionsResponseSchema, `${room(roomId)}/host-actions`)).hostActions,
    setVisibility: (roomId, visibility) =>
      request(roomSummarySchema, room(roomId), { method: 'PATCH', body: { visibility } }),
    issuePairingCode: (roomId) =>
      request(displayPairingCodeResponseSchema, `${room(roomId)}/pairing-code`, {
        method: 'POST',
      }),
    issueRealtimeCredential: async (roomId) =>
      (
        await request(
          adminRealtimeCredentialResponseSchema,
          `${room(roomId)}/realtime-credential`,
          {
            method: 'POST',
          },
        )
      ).credential,
    controlExperience: (roomId, action) =>
      request(experienceControlResponseSchema, `${room(roomId)}/experience/${action}`, {
        method: 'POST',
      }),
  };
}

/** Messages for the administrator; the code comes from the server and never carries internal detail. */
export function describeApiError(error: unknown, t: AdminTranslator): string {
  if (!(error instanceof ApiError)) return t('admin.error.generic');
  switch (error.code) {
    case 'NETWORK_ERROR':
      return t('admin.error.network');
    case 'UNAUTHENTICATED':
      return t('admin.error.unauthenticated');
    case 'RATE_LIMITED':
      return t('admin.error.rateLimited');
    case 'ROOM_NOT_FOUND':
      return t('admin.error.roomNotFound');
    case 'ROOM_NOT_OPEN':
      return t('admin.error.roomNotOpen');
    case 'INVALID_STATE_TRANSITION':
      return t('admin.error.invalidStateTransition');
    case 'INVALID_CONFIGURATION':
      return t('admin.error.invalidConfiguration');
    case 'LOCALE_NOT_SUPPORTED':
      return t('admin.error.localeNotSupported');
    case 'INVALID_MESSAGE':
      return t('admin.error.invalidMessage');
    case 'FORBIDDEN':
      return t('admin.error.forbidden');
    case 'EXPERIENCE_TIMEOUT':
    case 'EXPERIENCE_INTERNAL_ERROR':
      return t('admin.error.experienceFailed');
    case 'DISPLAY_NOT_CONNECTED':
      return t('admin.error.displayNotConnected');
    case 'DISPLAY_NOT_USED':
      return t('admin.error.displayNotUsed');
    case 'INVALID_CREDENTIALS':
      return t('admin.login.error.wrongCredentials');
    case 'EMAIL_IN_USE':
      return t('admin.error.emailInUse');
    case 'WEAK_PASSWORD':
      return t('admin.error.weakPassword');
    case 'GUEST_ACCOUNT_NOT_ALLOWED':
      return t('admin.error.guestAccount');
    case 'IDENTITY_PROVIDER_UNAVAILABLE':
      return t('admin.error.identityUnavailable');
    case 'OPEN_ROOM_LIMIT_REACHED':
      return t('admin.error.openRoomLimit');
    case 'ROOM_CREATION_LIMIT_REACHED':
      return t('admin.error.roomCreationLimit');
    case 'EXPERIENCE_NOT_FOUND':
      return t('admin.error.experienceNotFound');
    case 'COMMAND_NOT_ALLOWED':
      // A game's host action that does not apply at this moment of the game.
      return t('admin.error.actionNotAllowed');
    case 'INTERNAL_ERROR':
    case 'INVALID_RESPONSE':
    case 'ROOM_FULL':
    case 'SESSION_EXPIRED':
    case 'PARTICIPANT_NOT_FOUND':
    case 'INVALID_COMMAND':
    case 'INVALID_EXPERIENCE_COMMAND':
    case 'EXPERIENCE_NOT_READY':
    case 'UNSUPPORTED_PROTOCOL_VERSION':
    case 'UNSUPPORTED_SDK_VERSION':
    case 'PAIRING_CODE_INVALID':
    case 'PAIRING_CODE_EXPIRED':
      return t('admin.error.server');
  }
}
