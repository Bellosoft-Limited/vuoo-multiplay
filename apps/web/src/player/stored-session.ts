import { participantJoinResponseSchema, type ParticipantJoinResponse } from '@vuoo/contracts';

// The participant credential lives in the tab's `sessionStorage` (ADR-0004): it survives reloading the page
// and a mobile browser that discards the tab in the background, and disappears when the tab closes. It is
// valid only for the room session it was issued for and is cleared when that session ends. It never goes
// to the URL or the log (invariant 6). Storage may be missing or throw (private tab, blocked data): the screen works without it.

const KEY = 'vuoo.controller.session';

export interface StoredSessionStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultStorage(): StoredSessionStorage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function loadStoredSession(
  storage: StoredSessionStorage | null = defaultStorage(),
): ParticipantJoinResponse | null {
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) return null;
    const parsed = participantJoinResponseSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function saveStoredSession(
  session: ParticipantJoinResponse,
  storage: StoredSessionStorage | null = defaultStorage(),
): void {
  try {
    storage?.setItem(KEY, JSON.stringify(session));
  } catch {
    // No storage: reloading the page asks for a new join.
  }
}

export function clearStoredSession(storage: StoredSessionStorage | null = defaultStorage()): void {
  try {
    storage?.removeItem(KEY);
  } catch {
    // Nada a apagar.
  }
}
