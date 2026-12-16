// The creator's saved levels (GDD §7, "Level editor"): named levels kept in the browser's local storage, never on the
// server. A room never refers to them: the editor copies a saved level into the field when it is added. An unreadable
// or tampered store reads as empty, and entries that do not parse are skipped.
import { customLevelSchema, levelNameSchema, type CustomLevel } from '../contracts.js';
import { withoutOwnTime } from './level-editor-model.js';

/** The local storage key: one JSON array for every saved level. */
export const SAVED_LEVELS_KEY = 'firewater.savedLevels';
/** At most this many saved levels. */
export const MAX_SAVED_LEVELS = 50;
/** Sent on the window after a change, so every editor of the page lists the same levels. */
const CHANGED_EVENT = 'firewater:saved-levels';

export type SaveOutcome = 'saved' | 'full' | 'invalid' | 'unavailable';

export interface SavedLevelStore {
  /** Every saved level, sorted by name in the form's language. */
  list(): CustomLevel[];
  find(name: string): CustomLevel | undefined;
  /** Saves the level under its name, replacing a saved level of the same name. */
  save(level: CustomLevel): SaveOutcome;
  remove(name: string): void;
  /** Called after any change, from this page or another tab; returns the function that stops listening. */
  subscribe(listener: () => void): () => void;
}

/** A name as the store keeps it: trimmed; `null` when its length is out of range. */
export function savedLevelName(name: string): string | null {
  const parsed = levelNameSchema.safeParse(name);
  return parsed.success ? parsed.data : null;
}

/** The levels in a stored JSON string; anything that does not parse is left out, and so is a repeated name. */
export function parseSavedLevels(raw: string | null): CustomLevel[] {
  if (!raw) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const levels: CustomLevel[] = [];
  for (const entry of value.slice(0, MAX_SAVED_LEVELS) as unknown[]) {
    const parsed = customLevelSchema.safeParse(withoutOwnTime(entry));
    if (!parsed.success || levels.some((level) => level.name === parsed.data.name)) continue;
    levels.push(parsed.data);
  }
  return levels;
}

/** The store of `win`'s local storage; works (empty, refusing to save) when the browser gives no storage. */
export function createSavedLevelStore(win: Window | null, locale: string): SavedLevelStore {
  const storage = (): Storage | null => {
    try {
      return win?.localStorage ?? null;
    } catch {
      return null;
    }
  };
  const read = (): CustomLevel[] => {
    try {
      return parseSavedLevels(storage()?.getItem(SAVED_LEVELS_KEY) ?? null);
    } catch {
      return [];
    }
  };
  const write = (levels: readonly CustomLevel[]): boolean => {
    const target = storage();
    if (!target) return false;
    try {
      target.setItem(SAVED_LEVELS_KEY, JSON.stringify(levels));
    } catch {
      return false;
    }
    win?.dispatchEvent(new Event(CHANGED_EVENT));
    return true;
  };
  const byName = (a: CustomLevel, b: CustomLevel) => a.name.localeCompare(b.name, locale);

  return {
    list: () => read().sort(byName),
    find(name) {
      const key = savedLevelName(name);
      return key === null ? undefined : read().find((level) => level.name === key);
    },
    save(level) {
      const parsed = customLevelSchema.safeParse(level);
      if (!parsed.success) return 'invalid';
      const levels = read();
      const others = levels.filter((saved) => saved.name !== parsed.data.name);
      if (others.length === levels.length && levels.length >= MAX_SAVED_LEVELS) return 'full';
      return write([...others, parsed.data]) ? 'saved' : 'unavailable';
    },
    remove(name) {
      const key = savedLevelName(name);
      if (key === null) return;
      const levels = read();
      const kept = levels.filter((level) => level.name !== key);
      if (kept.length !== levels.length) write(kept);
    },
    subscribe(listener) {
      if (!win) return () => undefined;
      const onStorage = (event: StorageEvent) => {
        if (event.key === null || event.key === SAVED_LEVELS_KEY) listener();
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
