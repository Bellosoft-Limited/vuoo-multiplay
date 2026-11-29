import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ROOM_VISIBILITY,
  MAX_OPEN_ROOMS_PER_USER,
  MAX_ROOM_CREATIONS_PER_WINDOW,
  ROOM_VISIBILITIES,
  checkRoomCreationLimits,
  roomAcceptsVisibilityChange,
  roomCreationWindowStart,
  ROOM_SESSION_MAX_AGE_MS,
  isRoomSessionExpired,
  roomSessionExpiryCutoff,
  PUBLIC_CODE_ALPHABET,
  ROOM_SESSION_STATUSES,
  ROOM_STATUSES,
  isValidPublicCode,
  roomActionEndsSession,
  roomActionStartsSession,
  transitionRoom,
  transitionRoomSession,
  type RoomAction,
  type RoomSessionAction,
} from './room.js';

const ROOM_ACTIONS: RoomAction[] = ['open', 'close', 'restart', 'archive'];
const SESSION_ACTIONS: RoomSessionAction[] = ['activate', 'beginClosing', 'finishClosing'];

describe('room state machine (docs/domain-model.md §5)', () => {
  it.each([
    ['DRAFT', 'open', 'OPEN'],
    ['DRAFT', 'archive', 'ARCHIVED'],
    ['OPEN', 'close', 'CLOSED'],
    ['OPEN', 'restart', 'OPEN'],
    ['CLOSED', 'open', 'OPEN'],
    ['CLOSED', 'archive', 'ARCHIVED'],
  ] as const)('%s --%s--> %s', (from, action, to) => {
    expect(transitionRoom(from, action)).toEqual({ ok: true, to });
  });

  const valid = new Set([
    'DRAFT:open',
    'DRAFT:archive',
    'OPEN:close',
    'OPEN:restart',
    'CLOSED:open',
    'CLOSED:archive',
  ]);
  const invalid = ROOM_STATUSES.flatMap((from) =>
    ROOM_ACTIONS.filter((action) => !valid.has(`${from}:${action}`)).map(
      (action) => [from, action] as const,
    ),
  );

  it.each(invalid)('%s --%s--> rejected with INVALID_STATE_TRANSITION', (from, action) => {
    expect(transitionRoom(from, action)).toEqual({ ok: false, code: 'INVALID_STATE_TRANSITION' });
  });

  it('every state has at least one tested invalid transition', () => {
    expect(new Set(invalid.map(([from]) => from))).toEqual(new Set(ROOM_STATUSES));
  });

  it('open and restart create a new session; close and restart end the current one', () => {
    expect(ROOM_ACTIONS.filter(roomActionStartsSession)).toEqual(['open', 'restart']);
    expect(ROOM_ACTIONS.filter(roomActionEndsSession)).toEqual(['close', 'restart']);
  });
});

describe('session state machine (docs/domain-model.md §6)', () => {
  it.each([
    ['CREATED', 'activate', 'ACTIVE'],
    ['ACTIVE', 'beginClosing', 'CLOSING'],
    ['CLOSING', 'finishClosing', 'CLOSED'],
  ] as const)('%s --%s--> %s', (from, action, to) => {
    expect(transitionRoomSession(from, action)).toEqual({ ok: true, to });
  });

  const valid = new Set(['CREATED:activate', 'ACTIVE:beginClosing', 'CLOSING:finishClosing']);
  const invalid = ROOM_SESSION_STATUSES.flatMap((from) =>
    SESSION_ACTIONS.filter((action) => !valid.has(`${from}:${action}`)).map(
      (action) => [from, action] as const,
    ),
  );

  it.each(invalid)('%s --%s--> rejected with INVALID_STATE_TRANSITION', (from, action) => {
    expect(transitionRoomSession(from, action)).toEqual({
      ok: false,
      code: 'INVALID_STATE_TRANSITION',
    });
  });

  it('an ended session does not go back to ACTIVE', () => {
    expect(transitionRoomSession('CLOSED', 'activate').ok).toBe(false);
  });
});

describe('public_code (ADR-0006)', () => {
  it('alphabet without ambiguous characters', () => {
    expect(PUBLIC_CODE_ALPHABET).not.toMatch(/[01IOL]/);
    expect(PUBLIC_CODE_ALPHABET).toHaveLength(31);
  });

  it.each(['ABC234', 'ZZZZZZ', '234567'])('accepts %s', (code) => {
    expect(isValidPublicCode(code)).toBe(true);
  });

  it.each(['abc234', 'ABC23', 'ABC2345', 'ABC0DE', 'ABCIDE', 'ABCLDE', 'ABC-23'])(
    'rejects %s',
    (code) => {
      expect(isValidPublicCode(code)).toBe(false);
    },
  );
});

describe('expiry of the open session (ADR-0006)', () => {
  const openedAt = new Date('2026-11-06T10:00:00Z');
  const after = (ms: number) => new Date(openedAt.getTime() + ms);

  it('is 24 h long', () => {
    expect(ROOM_SESSION_MAX_AGE_MS).toBe(86_400_000);
  });

  it('expires once 24 h are complete, not before', () => {
    expect(isRoomSessionExpired(openedAt, after(ROOM_SESSION_MAX_AGE_MS - 1))).toBe(false);
    expect(isRoomSessionExpired(openedAt, after(ROOM_SESSION_MAX_AGE_MS))).toBe(true);
    expect(isRoomSessionExpired(openedAt, after(ROOM_SESSION_MAX_AGE_MS + 1))).toBe(true);
  });

  it('accepts another deadline and does not expire a session without an opening time', () => {
    expect(isRoomSessionExpired(openedAt, after(1000), 1000)).toBe(true);
    expect(isRoomSessionExpired(null, after(ROOM_SESSION_MAX_AGE_MS * 2))).toBe(false);
  });

  it('the cutoff is the most recent opening instant already expired', () => {
    expect(roomSessionExpiryCutoff(after(ROOM_SESSION_MAX_AGE_MS))).toEqual(openedAt);
  });
});

describe('room visibility and creation limits (ADR-0006)', () => {
  const now = new Date('2026-11-28T12:00:00Z');
  const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * 60_000);

  it('defaults to private and lists the two visibilities', () => {
    expect(DEFAULT_ROOM_VISIBILITY).toBe('private');
    expect([...ROOM_VISIBILITIES]).toEqual(['public', 'private']);
  });

  it('changes visibility in every state except ARCHIVED', () => {
    for (const status of ROOM_STATUSES) {
      expect(roomAcceptsVisibilityChange(status), status).toBe(status !== 'ARCHIVED');
    }
  });

  it('allows a creation under both limits', () => {
    expect(checkRoomCreationLimits({ openRooms: 2, recentCreations: [at(5)], now })).toEqual({
      ok: true,
    });
  });

  it('refuses the 4th open room', () => {
    expect(
      checkRoomCreationLimits({ openRooms: MAX_OPEN_ROOMS_PER_USER, recentCreations: [], now }),
    ).toEqual({ ok: false, code: 'OPEN_ROOM_LIMIT_REACHED' });
  });

  it('refuses the 11th creation in an hour and says when the oldest one leaves the window', () => {
    const recent = Array.from({ length: MAX_ROOM_CREATIONS_PER_WINDOW }, (_, i) => at(50 - i));
    expect(checkRoomCreationLimits({ openRooms: 0, recentCreations: recent, now })).toEqual({
      ok: false,
      code: 'ROOM_CREATION_LIMIT_REACHED',
      retryAfterMs: 10 * 60_000,
    });
  });

  it('reports the open room limit first when both are reached', () => {
    const recent = Array.from({ length: MAX_ROOM_CREATIONS_PER_WINDOW }, (_, i) => at(i));
    expect(
      checkRoomCreationLimits({ openRooms: MAX_OPEN_ROOMS_PER_USER, recentCreations: recent, now }),
    ).toMatchObject({ code: 'OPEN_ROOM_LIMIT_REACHED' });
  });

  it('computes the window start', () => {
    expect(roomCreationWindowStart(now).toISOString()).toBe('2026-11-28T11:00:00.000Z');
  });
});
