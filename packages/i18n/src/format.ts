import type { Locale } from './locale.js';

type Formatter = Intl.NumberFormat | Intl.DateTimeFormat | Intl.ListFormat;

// Intl objects are comparatively expensive to build; formatters are reused per locale and options.
const cache = new Map<string, Formatter>();

function cached<T extends Formatter>(
  kind: string,
  locale: Locale,
  options: object | undefined,
  create: () => T,
): T {
  const id = `${kind}|${locale}|${JSON.stringify(options ?? {})}`;
  let formatter = cache.get(id);
  if (!formatter) {
    formatter = create();
    cache.set(id, formatter);
  }
  return formatter as T;
}

/** Number with the locale's grouping and decimal separators. */
export function formatNumber(
  locale: Locale,
  value: number,
  options?: Intl.NumberFormatOptions,
): string {
  return cached('number', locale, options, () => new Intl.NumberFormat(locale, options)).format(
    value,
  );
}

/** Ratio (`0.25`) as a percentage (`25%`). */
export function formatPercent(locale: Locale, ratio: number, fractionDigits = 0): string {
  return formatNumber(locale, ratio, {
    style: 'percent',
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
}

/** Date with the locale's order and month names. Default: medium date style (`28 Nov 2026`). */
export function formatDate(
  locale: Locale,
  value: Date | number,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' },
): string {
  return cached('date', locale, options, () => new Intl.DateTimeFormat(locale, options)).format(
    value,
  );
}

/** Date and time. Default: medium date, short time. */
export function formatDateTime(
  locale: Locale,
  value: Date | number,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' },
): string {
  return formatDate(locale, value, options);
}

/**
 * Duration in whole seconds as hours, minutes and seconds with unit labels (`2 mins 5 secs`), omitting zero
 * units except for a duration of zero (`0 secs`). Negative and fractional inputs are clamped and rounded down.
 */
export function formatDuration(locale: Locale, totalSeconds: number): string {
  const whole = Math.max(0, Math.floor(totalSeconds));
  const parts: [number, 'hour' | 'minute' | 'second'][] = [
    [Math.floor(whole / 3600), 'hour'],
    [Math.floor((whole % 3600) / 60), 'minute'],
    [whole % 60, 'second'],
  ];
  const shown = parts.filter(([amount]) => amount > 0);
  if (shown.length === 0) shown.push([0, 'second']);
  const pieces = shown.map(([amount, unit]) =>
    formatNumber(locale, amount, { style: 'unit', unit, unitDisplay: 'short' }),
  );
  const listOptions: Intl.ListFormatOptions = { type: 'unit', style: 'narrow' };
  return cached('list', locale, listOptions, () => new Intl.ListFormat(locale, listOptions)).format(
    pieces,
  );
}
