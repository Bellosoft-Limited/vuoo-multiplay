import { UI_LOCALE_STORAGE_KEY, isLocale, negotiateLocale, type Locale } from '@vuoo/i18n';

// UI locale of the Admin (ADR-0011): the stored choice if there is one, else the browser languages, else `en-GB`.
// It is only the default offered when a room is created; the room locale is then stored by the server.

export interface UiLocaleStorage {
  getItem(key: string): string | null;
}

function defaultStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function initialUiLocale(
  languages: readonly string[] = navigator.languages,
  storage: UiLocaleStorage | null = defaultStorage(),
): Locale {
  let stored: string | null = null;
  try {
    stored = storage?.getItem(UI_LOCALE_STORAGE_KEY) ?? null;
  } catch {
    // Blocked storage: fall back to the browser languages.
  }
  return isLocale(stored) ? stored : negotiateLocale(languages);
}

/** Name of the locale in its own language (the browser knows the endonym), so the selector needs no catalog entry. */
export function localeName(locale: Locale): string {
  return new Intl.DisplayNames([locale], { type: 'language' }).of(locale) ?? locale;
}

/** Keeps the operator's choice in this browser; blocked storage only means the choice is not remembered. */
export function storeUiLocale(
  locale: Locale,
  storage: Pick<Storage, 'setItem'> | null = defaultStorage(),
): void {
  try {
    storage?.setItem(UI_LOCALE_STORAGE_KEY, locale);
  } catch {
    // Blocked or full storage: the choice lasts until the page is reloaded.
  }
}
