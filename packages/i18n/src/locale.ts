import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale } from '@vuoo/contracts';

// The list and the type are owned by `@vuoo/contracts` (ring direction: contracts cannot import this package).
export { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale };

/** Reference catalog: every other locale must contain exactly its keys. */
export const REFERENCE_LOCALE: Locale = DEFAULT_LOCALE;

/**
 * `localStorage` key under which the web apps store the UI locale chosen in the header switch (docs/localization.md §2).
 * The package never touches storage itself: it has no DOM access.
 */
export const UI_LOCALE_STORAGE_KEY = 'vuoo.uiLocale';

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

interface Candidate {
  readonly tag: string;
  readonly quality: number;
}

function parseCandidates(requested: string | readonly (string | null | undefined)[]): Candidate[] {
  const parts =
    typeof requested === 'string'
      ? requested.split(',')
      : requested.filter((item): item is string => typeof item === 'string');
  const candidates: Candidate[] = [];
  for (const part of parts) {
    const [rawTag = '', ...parameters] = part.split(';');
    const tag = rawTag.trim().toLowerCase();
    if (tag === '' || tag === '*') continue;
    let quality = 1;
    for (const parameter of parameters) {
      const match = /^\s*q\s*=\s*([0-9.]+)\s*$/i.exec(parameter);
      if (match?.[1] !== undefined) quality = Number(match[1]);
    }
    if (Number.isNaN(quality) || quality <= 0) continue;
    candidates.push({ tag, quality });
  }
  // Array.prototype.sort is stable: equal quality keeps the order the caller gave.
  return candidates.sort((a, b) => b.quality - a.quality);
}

function matchCandidate(tag: string): Locale | undefined {
  const exact = SUPPORTED_LOCALES.find((locale) => locale.toLowerCase() === tag);
  if (exact) return exact;
  const language = tag.split('-')[0];
  return SUPPORTED_LOCALES.find((locale) => locale.split('-')[0]?.toLowerCase() === language);
}

/**
 * Picks the supported locale that best matches what a browser offers: an `Accept-Language` header value
 * (`"pt-BR,pt;q=0.9,en;q=0.8"`) or a `navigator.languages` list. An exact tag wins, then a tag with the same
 * language (`pt-PT` gives `pt-BR`, `en-US` gives `en-GB`). The first match in preference order is returned;
 * anything unsupported, empty or malformed falls back to `en-GB`.
 */
export function negotiateLocale(
  requested?: string | readonly (string | null | undefined)[] | null,
): Locale {
  if (requested === undefined || requested === null) return DEFAULT_LOCALE;
  for (const { tag } of parseCandidates(requested)) {
    const locale = matchCandidate(tag);
    if (locale) return locale;
  }
  return DEFAULT_LOCALE;
}
