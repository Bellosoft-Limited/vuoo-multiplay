// Small DOM helpers shared by the Display and the phone, plus race-time formatting through the locale.
import { formatNumber, type Locale } from '@vuoo/i18n';

import type { SuperautoramaKey } from '../catalogs.js';

export type Translate = (key: SuperautoramaKey, params?: Record<string, string | number>) => string;

export function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * A race or lap time: `12.345 s` under a minute, `1:02.345` from a minute on, with the locale's decimal separator.
 * Numbers go through `Intl`, never through string padding.
 */
export function formatRaceTime(t: Translate, locale: Locale, ms: number): string {
  const totalSeconds = Math.max(0, ms) / 1000;
  if (totalSeconds < 60) {
    return t('superautorama.time.seconds', {
      seconds: formatNumber(locale, totalSeconds, {
        minimumFractionDigits: 3,
        maximumFractionDigits: 3,
      }),
    });
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds - minutes * 60;
  return t('superautorama.time.minutes', {
    minutes: formatNumber(locale, minutes),
    seconds: formatNumber(locale, Math.floor(seconds * 1000) / 1000, {
      minimumIntegerDigits: 2,
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
    }),
  });
}
