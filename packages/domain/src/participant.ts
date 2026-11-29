// Participant: nickname and presence states (docs/domain-model.md §3.4, §7 and §9; ADR-0006).

import type { TransitionResult } from './room.js';

export const NICKNAME_MIN_LENGTH = 2;
export const NICKNAME_MAX_LENGTH = 20;
/** Combining marks per visible character after NFC: allows accents and emojis, blocks "zalgo text". */
export const NICKNAME_MAX_MARKS_PER_CHARACTER = 2;

export type NicknameValidation =
  | { ok: true; nickname: string; key: string }
  | { ok: false; reason: 'TOO_SHORT' | 'TOO_LONG' | 'INVALID_CHARACTERS' };

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function graphemes(value: string): string[] {
  return Array.from(segmenter.segment(value), (part) => part.segment);
}

/** Visible characters (graphemes): an emoji with a skin tone or a family counts as 1. */
export function nicknameLength(value: string): number {
  return graphemes(value).length;
}

/** ZWJ is only accepted joining two pictographs (compound emojis); elsewhere it is an invisible character. */
const EMOJI_ZWJ =
  /(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}]\uFE0F?)\u200D(?=\p{Extended_Pictographic})/gu;
/**
 * Control characters, invisible formatting (zero-width, bidi override), line separators,
 * private use, lone surrogates and unassigned code points.
 */
const FORBIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Cn}\p{Zl}\p{Zp}]/u;
/** A variation selector only counts right after an emoji or a key (keycap); elsewhere it is invisible. */
const EMOJI_VARIATION = /(?<=[\p{Extended_Pictographic}#*0-9])[︎️]/gu;
/**
 * Characters that look blank without being spaces: ignorable by default (Hangul fillers
 * U+3164, U+FFA0, U+115F, U+1160 etc.) and the empty braille pattern U+2800.
 */
const BLANK = /[\p{Default_Ignorable_Code_Point}⠀]/u;
/** At least one visible letter, number or symbol (emojis included). */
const VISIBLE = /[\p{L}\p{N}\p{S}]/u;
const COMBINING_MARK = /\p{M}/gu;
const VARIATION_SELECTOR = /[︎️]/gu;

/** Displayed and stored form: NFC, any kind of space becomes a single space, no leading or trailing spaces. */
export function normalizeNickname(value: string): string {
  return value
    .normalize('NFC')
    .replace(/\p{Zs}+/gu, ' ')
    .trim();
}

/**
 * Uniqueness key per session: lowercase and without accents (ADR-0006). NFKC unifies compatibility
 * forms that look the same on screen (full width, mathematical alphanumerics).
 */
export function nicknameKey(nickname: string): string {
  return normalizeNickname(nickname)
    .normalize('NFKC')
    .replace(VARIATION_SELECTOR, '')
    .normalize('NFD')
    .replace(COMBINING_MARK, '')
    .toLowerCase()
    .normalize('NFC');
}

export function validateNickname(input: string): NicknameValidation {
  const nickname = normalizeNickname(input);
  const withoutEmojiJoiners = nickname.replace(EMOJI_ZWJ, '').replace(EMOJI_VARIATION, '');
  if (FORBIDDEN.test(withoutEmojiJoiners) || BLANK.test(withoutEmojiJoiners)) {
    return { ok: false, reason: 'INVALID_CHARACTERS' };
  }
  const parts = graphemes(nickname);
  if (
    parts.some(
      (part) => (part.match(COMBINING_MARK)?.length ?? 0) > NICKNAME_MAX_MARKS_PER_CHARACTER,
    )
  ) {
    return { ok: false, reason: 'INVALID_CHARACTERS' };
  }
  if (parts.length < NICKNAME_MIN_LENGTH) return { ok: false, reason: 'TOO_SHORT' };
  if (parts.length > NICKNAME_MAX_LENGTH) return { ok: false, reason: 'TOO_LONG' };
  if (!VISIBLE.test(nickname)) return { ok: false, reason: 'INVALID_CHARACTERS' };
  return { ok: true, nickname, key: nicknameKey(nickname) };
}

/**
 * Final nickname in the session: the nickname itself if its key is free; otherwise the first free `Base N`,
 * with N starting at 2 (ADR-0006). The base is shortened when needed so the total fits in 20.
 * `nickname` must come from `validateNickname`; `taken` holds keys (`nicknameKey`).
 */
export function resolveNicknameConflict(nickname: string, taken: ReadonlySet<string>): string {
  if (!taken.has(nicknameKey(nickname))) return nickname;
  const base = graphemes(nickname);
  for (let suffix = 2; ; suffix++) {
    const tail = ` ${suffix}`;
    const room = NICKNAME_MAX_LENGTH - tail.length;
    const candidate = `${base.slice(0, room).join('').trimEnd()}${tail}`;
    if (!taken.has(nicknameKey(candidate))) return candidate;
  }
}

/**
 * Stored states (docs/domain-model.md §7). A participant who leaves or whose grace window expires is deleted, not stored as an
 * end state (ADR-0012): there is no `LEFT` or `EXPIRED` row.
 */
export const PARTICIPANT_STATUSES = ['JOINING', 'CONNECTED', 'DISCONNECTED'] as const;
export type ParticipantStatus = (typeof PARTICIPANT_STATUSES)[number];

/** Actions that change the stored state. */
export type ParticipantTransitionAction = 'connect' | 'disconnect';
/** Actions that delete the participant and its credentials (ADR-0012). */
export type ParticipantRemovalAction = 'leave' | 'expire';
export type ParticipantAction = ParticipantTransitionAction | ParticipantRemovalAction;

const PARTICIPANT_TRANSITIONS: Record<
  ParticipantStatus,
  Partial<Record<ParticipantTransitionAction, ParticipantStatus>>
> = {
  JOINING: { connect: 'CONNECTED' },
  CONNECTED: { disconnect: 'DISCONNECTED' },
  DISCONNECTED: { connect: 'CONNECTED' },
};

export function transitionParticipant(
  from: ParticipantStatus,
  action: ParticipantTransitionAction,
): TransitionResult<ParticipantStatus> {
  const to = PARTICIPANT_TRANSITIONS[from][action];
  return to ? { ok: true, to } : { ok: false, code: 'INVALID_STATE_TRANSITION' };
}

/** Source states of each removal (docs/domain-model.md §7): leaving needs a connection, expiring needs a drop. */
const PARTICIPANT_REMOVAL_SOURCES: Record<ParticipantRemovalAction, readonly ParticipantStatus[]> =
  {
    leave: ['CONNECTED'],
    expire: ['DISCONNECTED'],
  };

export function canRemoveParticipant(
  from: ParticipantStatus,
  action: ParticipantRemovalAction,
): boolean {
  return PARTICIPANT_REMOVAL_SOURCES[action].includes(from);
}

/** Grace window after losing the connection (ADR-0002: 60 s, configurable). */
export const PARTICIPANT_RESUME_WINDOW_MS = 60_000;

/** Instant before which the last seen presence no longer allows reconnection. */
export function participantResumeCutoff(
  now: Date,
  resumeWindowMs = PARTICIPANT_RESUME_WINDOW_MS,
): Date {
  return new Date(now.getTime() - resumeWindowMs);
}

/**
 * DISCONNECTED participant whose grace window has passed without the expiration having been recorded
 * (e.g. the server restarted during the window). Counts as expired (and is deleted): it neither reconnects nor takes a seat.
 */
export function participantResumeExpired(
  status: ParticipantStatus,
  lastSeenAt: Date | null,
  now: Date,
  resumeWindowMs = PARTICIPANT_RESUME_WINDOW_MS,
): boolean {
  return (
    status === 'DISCONNECTED' &&
    lastSeenAt !== null &&
    lastSeenAt.getTime() <= participantResumeCutoff(now, resumeWindowMs).getTime()
  );
}
