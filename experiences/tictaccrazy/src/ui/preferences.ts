// Per-player preferences kept in the browser, never on the server: nobody else sees them. If the browser refuses
// storage (private mode, blocked cookies) the choice lasts until the page is reloaded.
const PREVIEW_KEY = 'tictaccrazy.preview';
const SOUND_KEY = 'tictaccrazy.sound';
const COORDINATES_KEY = 'tictaccrazy.coordinates';

export interface Preference {
  get(): boolean;
  set(value: boolean): void;
}

/** A boolean preference over `storage` (may be unavailable), `true` until the player changes it. */
export function booleanPreference(key: string, storage: () => Storage | null): Preference {
  let memory = true;
  return {
    get() {
      try {
        const stored = storage()?.getItem(key);
        if (stored === 'true' || stored === 'false') memory = stored === 'true';
      } catch {
        // Storage refused: keep the value in memory.
      }
      return memory;
    },
    set(value) {
      memory = value;
      try {
        storage()?.setItem(key, String(value));
      } catch {
        // Storage refused: the value stays in memory.
      }
    },
  };
}

function browserStorage(doc: Document): () => Storage | null {
  return () => {
    try {
      return doc.defaultView?.localStorage ?? null;
    } catch {
      return null;
    }
  };
}

/** Whether the move preview is shown to this player. */
export function previewPreference(doc: Document): Preference {
  return booleanPreference(PREVIEW_KEY, browserStorage(doc));
}

/** Whether the letters of the rows and the numbers of the columns are drawn around the board (on until turned off). */
export function coordinatesPreference(doc: Document): Preference {
  return booleanPreference(COORDINATES_KEY, browserStorage(doc));
}

/** Whether the sound effects play for this player (on until they mute them). */
export function soundPreference(doc: Document): Preference {
  return booleanPreference(SOUND_KEY, browserStorage(doc));
}
