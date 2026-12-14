// The creator's saved panels (GDD §6, "Saved panels"): named drawings kept in the browser's local storage, never on
// the server. A room never refers to them: the editor copies the pieces into the field when a panel is picked. An
// unreadable or tampered store reads as empty, and entries that do not parse are skipped.
import { panelNameSchema } from '../contracts.js';
import type { PanelSpec } from '../rules/panel.js';
import {
  editorPanelOf,
  isEmpty,
  panelDraftSchema,
  panelName,
  toPanelValue,
  withName,
} from './panel-editor-model.js';

/** The local storage key: one JSON array for every saved panel. */
export const SAVED_PANELS_KEY = 'bandeja.savedPanels';
/** At most this many saved panels. */
export const MAX_SAVED_PANELS = 50;
/** Sent on the window after a change, so every editor of the page lists the same panels. */
const CHANGED_EVENT = 'bandeja:saved-panels';

export interface SavedPanel {
  readonly name: string;
  /** The drawing, with `name` set. */
  readonly panel: PanelSpec;
}

const savedPanelSchema = panelDraftSchema.extend({ name: panelNameSchema });

export type SaveOutcome = 'saved' | 'full' | 'invalid' | 'unavailable';

export interface SavedPanelStore {
  /** Every saved panel, sorted by name in the form's language. */
  list(): SavedPanel[];
  find(name: string): SavedPanel | undefined;
  /** Saves (or replaces) the drawing under that name. */
  save(name: string, panel: PanelSpec): SaveOutcome;
  remove(name: string): void;
  /** Called after any change, from this page or another tab; returns the function that stops listening. */
  subscribe(listener: () => void): () => void;
}

/** The panels in a stored JSON string; anything that does not parse, or is empty, is left out. */
export function parseSavedPanels(raw: string | null): SavedPanel[] {
  if (!raw) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const panels: SavedPanel[] = [];
  for (const entry of value.slice(0, MAX_SAVED_PANELS) as unknown[]) {
    const parsed = savedPanelSchema.safeParse(entry);
    if (!parsed.success || panels.some((saved) => saved.name === parsed.data.name)) continue;
    const panel = toPanelValue(editorPanelOf(parsed.data));
    if (panel) panels.push({ name: parsed.data.name, panel });
  }
  return panels;
}

/** The store of `win`'s local storage; works (empty, refusing to save) when the browser gives no storage. */
export function createSavedPanelStore(win: Window | null, locale: string): SavedPanelStore {
  const storage = (): Storage | null => {
    try {
      return win?.localStorage ?? null;
    } catch {
      return null;
    }
  };
  const read = (): SavedPanel[] => {
    try {
      return parseSavedPanels(storage()?.getItem(SAVED_PANELS_KEY) ?? null);
    } catch {
      return [];
    }
  };
  const write = (panels: readonly SavedPanel[]): boolean => {
    const target = storage();
    if (!target) return false;
    try {
      target.setItem(SAVED_PANELS_KEY, JSON.stringify(panels.map((saved) => saved.panel)));
    } catch {
      return false;
    }
    win?.dispatchEvent(new Event(CHANGED_EVENT));
    return true;
  };
  const byName = (a: SavedPanel, b: SavedPanel) => a.name.localeCompare(b.name, locale);

  return {
    list: () => read().sort(byName),
    find(name) {
      const key = panelName(name);
      return key === null ? undefined : read().find((saved) => saved.name === key);
    },
    save(name, panel) {
      const key = panelName(name);
      const drawing = editorPanelOf(panel);
      if (key === null || isEmpty(drawing)) return 'invalid';
      const value = toPanelValue(withName(drawing, key));
      if (!value) return 'invalid';
      const panels = read();
      const others = panels.filter((saved) => saved.name !== key);
      if (others.length === panels.length && panels.length >= MAX_SAVED_PANELS) return 'full';
      return write([...others, { name: key, panel: value }]) ? 'saved' : 'unavailable';
    },
    remove(name) {
      const key = panelName(name);
      if (key === null) return;
      const panels = read();
      const kept = panels.filter((saved) => saved.name !== key);
      if (kept.length !== panels.length) write(kept);
    },
    subscribe(listener) {
      if (!win) return () => undefined;
      const onStorage = (event: StorageEvent) => {
        if (event.key === null || event.key === SAVED_PANELS_KEY) listener();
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
