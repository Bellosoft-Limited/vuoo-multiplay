// Room and RoomSession: states and transitions (docs/domain-model.md §3.2, §3.3, §5 and §6; ADR-0006).

export const ROOM_STATUSES = ['DRAFT', 'OPEN', 'CLOSED', 'ARCHIVED'] as const;
export type RoomStatus = (typeof ROOM_STATUSES)[number];

export const ROOM_SESSION_STATUSES = ['CREATED', 'ACTIVE', 'CLOSING', 'CLOSED'] as const;
export type RoomSessionStatus = (typeof ROOM_SESSION_STATUSES)[number];

/** Sessions not yet ended: at most one per room (docs/domain-model.md §11). */
export const UNFINISHED_ROOM_SESSION_STATUSES = [
  'CREATED',
  'ACTIVE',
  'CLOSING',
] as const satisfies readonly RoomSessionStatus[];

export const DEFAULT_MAX_PARTICIPANTS = 100;

/**
 * Who may find the room without its link, QR Code or code (ADR-0006). `private` rooms are never listed.
 * Changeable by the owner while the room is not archived.
 */
export const ROOM_VISIBILITIES = ['public', 'private'] as const;
export type RoomVisibility = (typeof ROOM_VISIBILITIES)[number];
export const DEFAULT_ROOM_VISIBILITY: RoomVisibility = 'private';

/** A room can still be edited (visibility) until it is archived (docs/domain-model.md §5). */
export function roomAcceptsVisibilityChange(status: RoomStatus): boolean {
  return status !== 'ARCHIVED';
}

/** Creation limits per user (ADR-0006): the single place for the values, to revisit with and event data. */
export const MAX_OPEN_ROOMS_PER_USER = 3;

/**
 * Rooms that count against MAX_OPEN_ROOMS_PER_USER (ADR-0006): open ones, and drafts (the web app opens a room right
 * after creating it, ADR-0004). Closing a room frees its place; a closed room can be reopened while the user is below
 * the limit.
 */
export const ROOM_STATUSES_IN_LIMIT = ['DRAFT', 'OPEN'] as const satisfies readonly RoomStatus[];
export const countsTowardsRoomLimit = (status: RoomStatus): boolean =>
  (ROOM_STATUSES_IN_LIMIT as readonly RoomStatus[]).includes(status);
export const MAX_ROOM_CREATIONS_PER_WINDOW = 10;
export const ROOM_CREATION_WINDOW_MS = 60 * 60 * 1000;

/** A creation counts against the hourly limit only if it happened after this instant (exclusive). */
export function roomCreationWindowStart(now: Date, windowMs = ROOM_CREATION_WINDOW_MS): Date {
  return new Date(now.getTime() - windowMs);
}

export type RoomCreationLimitCheck =
  | { ok: true }
  | { ok: false; code: 'OPEN_ROOM_LIMIT_REACHED' }
  | { ok: false; code: 'ROOM_CREATION_LIMIT_REACHED'; retryAfterMs: number };

/**
 * Decides whether a user may create one more room (ADR-0006). `openRooms` counts the user's non-archived rooms;
 * `recentCreations` holds the creation instants inside the window, oldest first. Rooms are never deleted,
 * so archiving a room frees an open slot but does not give back a creation of the hour.
 */
export function checkRoomCreationLimits(
  input: { openRooms: number; recentCreations: readonly Date[]; now: Date },
  limits: { maxOpenRooms: number; maxCreations: number; windowMs: number } = {
    maxOpenRooms: MAX_OPEN_ROOMS_PER_USER,
    maxCreations: MAX_ROOM_CREATIONS_PER_WINDOW,
    windowMs: ROOM_CREATION_WINDOW_MS,
  },
): RoomCreationLimitCheck {
  if (input.openRooms >= limits.maxOpenRooms) return { ok: false, code: 'OPEN_ROOM_LIMIT_REACHED' };
  if (input.recentCreations.length >= limits.maxCreations) {
    // The creation that must leave the window for a new one to fit.
    const blocking = input.recentCreations[input.recentCreations.length - limits.maxCreations];
    const retryAfterMs = blocking
      ? Math.max(0, blocking.getTime() + limits.windowMs - input.now.getTime())
      : 0;
    return { ok: false, code: 'ROOM_CREATION_LIMIT_REACHED', retryAfterMs };
  }
  return { ok: true };
}

/** A session open for this long is ended automatically (ADR-0006). */
export const ROOM_SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Opening instant from which (inclusive) a session still open at `now` has already expired. */
export function roomSessionExpiryCutoff(now: Date, maxAgeMs = ROOM_SESSION_MAX_AGE_MS): Date {
  return new Date(now.getTime() - maxAgeMs);
}

/** A session opened at `openedAt` is past its deadline at `now` (ADR-0006). Without an opening time it does not expire. */
export function isRoomSessionExpired(
  openedAt: Date | null,
  now: Date,
  maxAgeMs = ROOM_SESSION_MAX_AGE_MS,
): boolean {
  return (
    openedAt !== null && openedAt.getTime() <= roomSessionExpiryCutoff(now, maxAgeMs).getTime()
  );
}

export const PUBLIC_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const PUBLIC_CODE_LENGTH = 6;
export const PUBLIC_CODE_PATTERN = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;

export function isValidPublicCode(code: string): boolean {
  return PUBLIC_CODE_PATTERN.test(code);
}

export type TransitionResult<S> =
  { ok: true; to: S } | { ok: false; code: 'INVALID_STATE_TRANSITION' };

/**
 * `restart` keeps the room OPEN, but ends the current session and creates another (docs/domain-model.md §5).
 * `open` from CLOSED also creates a new session: an ended session does not reopen.
 */
export type RoomAction = 'open' | 'close' | 'restart' | 'archive';

const ROOM_TRANSITIONS: Record<RoomStatus, Partial<Record<RoomAction, RoomStatus>>> = {
  DRAFT: { open: 'OPEN', archive: 'ARCHIVED' },
  OPEN: { close: 'CLOSED', restart: 'OPEN' },
  CLOSED: { open: 'OPEN', archive: 'ARCHIVED' },
  ARCHIVED: {},
};

export function transitionRoom(from: RoomStatus, action: RoomAction): TransitionResult<RoomStatus> {
  const to = ROOM_TRANSITIONS[from][action];
  return to ? { ok: true, to } : { ok: false, code: 'INVALID_STATE_TRANSITION' };
}

/** Actions that create a new RoomSession. */
export function roomActionStartsSession(action: RoomAction): boolean {
  return action === 'open' || action === 'restart';
}

/** Actions that end the current RoomSession (and invalidate its credentials). */
export function roomActionEndsSession(action: RoomAction): boolean {
  return action === 'close' || action === 'restart';
}

export type RoomSessionAction = 'activate' | 'beginClosing' | 'finishClosing';

const ROOM_SESSION_TRANSITIONS: Record<
  RoomSessionStatus,
  Partial<Record<RoomSessionAction, RoomSessionStatus>>
> = {
  CREATED: { activate: 'ACTIVE' },
  ACTIVE: { beginClosing: 'CLOSING' },
  CLOSING: { finishClosing: 'CLOSED' },
  CLOSED: {},
};

export function transitionRoomSession(
  from: RoomSessionStatus,
  action: RoomSessionAction,
): TransitionResult<RoomSessionStatus> {
  const to = ROOM_SESSION_TRANSITIONS[from][action];
  return to ? { ok: true, to } : { ok: false, code: 'INVALID_STATE_TRANSITION' };
}
