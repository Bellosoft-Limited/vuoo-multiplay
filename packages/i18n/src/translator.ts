import { REFERENCE_LOCALE, type Locale } from './locale.js';

export type PluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';

/**
 * Exact forms of a plural message: a `count` equal to the number picks the form before any `Intl.PluralRules`
 * category, in every locale. Only `0` exists ("No participants" instead of "0 participants"); it replaces dedicated
 * "none" keys.
 */
export const EXACT_PLURAL_FORMS = ['0'] as const;
export type ExactPluralForm = (typeof EXACT_PLURAL_FORMS)[number];

/**
 * Plural variants of one message, selected by the `count` parameter: an exact form (`0`) first, otherwise the
 * `Intl.PluralRules` category of the locale. `other` is mandatory; the current locales need only `one` and `other`.
 */
export type PluralMessage = { readonly other: string } & {
  readonly [Category in Exclude<PluralCategory, 'other'>]?: string;
} & { readonly [Form in ExactPluralForm]?: string };

export type MessageValue = string | PluralMessage;

/** Flat map from a dotted key to a message. Namespaces are files, not nesting. */
export type Catalog<K extends string = string> = { readonly [Key in K]: MessageValue };

/** One catalog per supported locale; a missing key in any of them is a type error. */
export type Catalogs<K extends string = string> = { readonly [L in Locale]: Catalog<K> };

export type MessageParams = Readonly<Record<string, string | number>>;

export interface Translator<K extends string = string> {
  (key: K, params?: MessageParams): string;
  readonly locale: Locale;
  /** True when the key exists in this locale's catalog or in the reference one. */
  has(key: string): boolean;
}

const PLURAL_CATEGORIES: readonly PluralCategory[] = ['zero', 'one', 'two', 'few', 'many', 'other'];

// `{name}` is a parameter; `{{` and `}}` are literal braces.
const TOKEN = /\{\{|\}\}|\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

const pluralRules = new Map<Locale, Intl.PluralRules>();
const numberFormats = new Map<Locale, Intl.NumberFormat>();

function pluralRulesFor(locale: Locale): Intl.PluralRules {
  let rules = pluralRules.get(locale);
  if (!rules) {
    rules = new Intl.PluralRules(locale);
    pluralRules.set(locale, rules);
  }
  return rules;
}

function numberFormatFor(locale: Locale): Intl.NumberFormat {
  let format = numberFormats.get(locale);
  if (!format) {
    format = new Intl.NumberFormat(locale);
    numberFormats.set(locale, format);
  }
  return format;
}

/** The plural categories a locale distinguishes (for tooling and tests). */
export function pluralCategories(locale: Locale): readonly PluralCategory[] {
  const supported = pluralRulesFor(locale).resolvedOptions().pluralCategories;
  return PLURAL_CATEGORIES.filter((category) => supported.includes(category));
}

/** Names of the `{param}` placeholders of a message, over all its plural variants, sorted. */
export function messageParams(value: MessageValue): readonly string[] {
  const texts = typeof value === 'string' ? [value] : Object.values(value);
  const names = new Set<string>();
  for (const text of texts) {
    for (const match of text.matchAll(TOKEN)) {
      if (match[1] !== undefined) names.add(match[1]);
    }
  }
  return [...names].sort();
}

function interpolate(locale: Locale, text: string, params: MessageParams | undefined): string {
  return text.replace(TOKEN, (token, name: string | undefined) => {
    if (token === '{{') return '{';
    if (token === '}}') return '}';
    if (name === undefined || params === undefined || !Object.hasOwn(params, name)) return token;
    const value = params[name];
    if (typeof value === 'number') return numberFormatFor(locale).format(value);
    return value ?? token;
  });
}

function selectVariant(
  locale: Locale,
  value: MessageValue,
  params: MessageParams | undefined,
): string {
  if (typeof value === 'string') return value;
  const count = params?.['count'];
  if (typeof count !== 'number') return value.other;
  // An exact form wins over the locale rules, which would put 0 in `other` (en-GB) or `one` (pt-BR).
  if (count === 0 && value['0'] !== undefined) return value['0'];
  return value[pluralRulesFor(locale).select(count)] ?? value.other;
}

/**
 * Builds `t(key, params)` for one locale. Parameters are replaced by name (`{nickname}`); numbers are
 * formatted for the locale. A plural message picks its variant from the numeric `count` parameter.
 * A key missing from the locale falls back to the reference locale, and a key missing from both returns the
 * key itself so the gap is visible on screen; the key parity test and the types make that unreachable in
 * shipped code. Text is never assembled from fragments: a sentence is one message with parameters.
 */
export function createTranslator<K extends string>(
  locale: Locale,
  catalogs: Catalogs<K>,
): Translator<K> {
  const own: Catalog = catalogs[locale];
  const reference: Catalog = catalogs[REFERENCE_LOCALE];

  const find = (key: string): { value: MessageValue; locale: Locale } | undefined => {
    if (Object.hasOwn(own, key)) return { value: own[key] as MessageValue, locale };
    if (Object.hasOwn(reference, key)) {
      return { value: reference[key] as MessageValue, locale: REFERENCE_LOCALE };
    }
    return undefined;
  };

  const translate = (key: K, params?: MessageParams): string => {
    const found = find(key);
    if (!found) return key;
    return interpolate(found.locale, selectVariant(found.locale, found.value, params), params);
  };

  return Object.assign(translate, { locale, has: (key: string) => find(key) !== undefined });
}
