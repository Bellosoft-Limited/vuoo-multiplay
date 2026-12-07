// Plain-DOM helpers shared by the screens (ADR-0009: no React, no HTML strings), plus clock formatting through the
// locale.
import { formatNumber, type Locale } from '@vuoo/i18n';

import type { BandejaKey } from '../catalogs.js';

export type Translate = (key: BandejaKey, params?: Record<string, string | number>) => string;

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

/** A match clock, `m:ss`, rounded up to the second so it reads 0:00 only at the end. Numbers go through `Intl`. */
export function formatClock(t: Translate, locale: Locale, ms: number): string {
  const total = Math.ceil(Math.max(0, ms) / 1000);
  return t('bandeja.time.clock', {
    minutes: formatNumber(locale, Math.floor(total / 60)),
    seconds: formatNumber(locale, total % 60, { minimumIntegerDigits: 2 }),
  });
}
