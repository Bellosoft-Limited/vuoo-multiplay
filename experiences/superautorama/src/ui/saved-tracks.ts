// The creator's saved tracks (GDD §6, "Saved tracks"): named drawings kept in the browser's local storage, never on
// the server. A room never refers to them: the editors copy the points and flat crossings into the field when a track
// is picked. An unreadable or tampered store reads as empty, entries that do not parse are skipped, and flat
// crossings that do not parse read as none.
import { z } from 'zod';

import { TRACK_SPACE, trackNameSchema } from '../contracts.js';
import { TRACK_LIMITS } from '../rules/track.js';
import { clampPoint, parseFlat, type EditorPoint } from './track-editor-model.js';

/** The local storage key: one JSON array for every saved track. */
export const SAVED_TRACKS_KEY = 'superautorama.savedTracks';
/** At most this many saved tracks. */
export const MAX_SAVED_TRACKS = 50;
/** Sent on the window after a change, so every editor of the page lists the same tracks. */
const CHANGED_EVENT = 'superautorama:saved-tracks';

export interface SavedTrack {
  readonly name: string;
  readonly points: readonly EditorPoint[];
  /** Indexes of the crossings that are flat; every other crossing is a bridge. */
  readonly flat: readonly number[];
}

const savedTrackSchema = z.object({
  name: trackNameSchema,
  points: z
    .array(
      z.tuple([
        z.number().min(0).max(TRACK_SPACE.width),
        z.number().min(0).max(TRACK_SPACE.height),
      ]),
    )
    .min(1)
    .max(TRACK_LIMITS.maxPoints),
  flat: z.unknown().optional(),
});

export type SaveOutcome = 'saved' | 'full' | 'invalid' | 'unavailable';

export interface SavedTrackStore {
  /** Every saved track, sorted by name in the form's language. */
  list(): SavedTrack[];
  find(name: string): SavedTrack | undefined;
  /** Saves (or replaces) the track of that name. */
  save(name: string, points: readonly EditorPoint[], flat?: readonly number[]): SaveOutcome;
  remove(name: string): void;
  /** Called after any change, from this page or another tab; returns the function that stops listening. */
  subscribe(listener: () => void): () => void;
}

/** A name as the store keeps it: trimmed; `null` when its length is out of range. */
export function savedTrackName(name: string): string | null {
  const parsed = trackNameSchema.safeParse(name);
  return parsed.success ? parsed.data : null;
}

/** The tracks in a stored JSON string; anything that does not parse is left out. */
export function parseSavedTracks(raw: string | null): SavedTrack[] {
  if (!raw) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const tracks: SavedTrack[] = [];
  for (const entry of value.slice(0, MAX_SAVED_TRACKS) as unknown[]) {
    const parsed = savedTrackSchema.safeParse(entry);
    if (!parsed.success || tracks.some((track) => track.name === parsed.data.name)) continue;
    tracks.push({
      name: parsed.data.name,
      points: parsed.data.points.map(([x, y]) => clampPoint(x, y)),
      flat: parseFlat(parsed.data),
    });
  }
  return tracks;
}

/** The store of `win`'s local storage; works (empty, refusing to save) when the browser gives no storage. */
export function createSavedTrackStore(win: Window | null, locale: string): SavedTrackStore {
  const storage = (): Storage | null => {
    try {
      return win?.localStorage ?? null;
    } catch {
      return null;
    }
  };
  const read = (): SavedTrack[] => {
    try {
      return parseSavedTracks(storage()?.getItem(SAVED_TRACKS_KEY) ?? null);
    } catch {
      return [];
    }
  };
  const write = (tracks: readonly SavedTrack[]): boolean => {
    const target = storage();
    if (!target) return false;
    try {
      target.setItem(SAVED_TRACKS_KEY, JSON.stringify(tracks));
    } catch {
      return false;
    }
    win?.dispatchEvent(new Event(CHANGED_EVENT));
    return true;
  };
  const byName = (a: SavedTrack, b: SavedTrack) => a.name.localeCompare(b.name, locale);

  return {
    list: () => read().sort(byName),
    find(name) {
      const key = savedTrackName(name);
      return key === null ? undefined : read().find((track) => track.name === key);
    },
    save(name, points, flat = []) {
      const key = savedTrackName(name);
      if (key === null || points.length === 0 || points.length > TRACK_LIMITS.maxPoints) {
        return 'invalid';
      }
      const tracks = read();
      const others = tracks.filter((track) => track.name !== key);
      if (others.length === tracks.length && tracks.length >= MAX_SAVED_TRACKS) return 'full';
      const saved = {
        name: key,
        points: points.map(([x, y]) => clampPoint(x, y)),
        flat: parseFlat({ flat }),
      };
      return write([...others, saved]) ? 'saved' : 'unavailable';
    },
    remove(name) {
      const key = savedTrackName(name);
      if (key === null) return;
      const tracks = read();
      const kept = tracks.filter((track) => track.name !== key);
      if (kept.length !== tracks.length) write(kept);
    },
    subscribe(listener) {
      if (!win) return () => undefined;
      const onStorage = (event: StorageEvent) => {
        if (event.key === null || event.key === SAVED_TRACKS_KEY) listener();
      };
      win.addEventListener(CHANGED_EVENT, listener);
      win.addEventListener('storage', onStorage);
      return () => {
        win.removeEventListener(CHANGED_EVENT, listener);
        win.removeEventListener('storage', onStorage);
      };
    },
  };
}
