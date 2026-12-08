// Texts the big screen and the phone share (GDD §7, §8): a level's title, an `m:ss` time and the final summary's title. Every string comes from
// the room's translator, passed in (ADR-0011).
import { formatNumber, type Locale, type MessageParams } from '@vuoo/i18n';

import { LEVEL_NAME_KEYS, type FirewaterKey } from '../catalogs.js';
import type { ClearWire } from '../contracts.js';
import { BUILT_IN_LEVELS } from '../rules/levels/index.js';

export type Translate = (key: FirewaterKey, params?: MessageParams) => string;

/**
 * `m:ss` of a time, in the locale's digits. The running clock counts whole seconds up (`'up'`: 0.2 s left still shows
 * 0:01); level times count them down (`'down'`: 65.9 s is 1:05).
 */
export function clockText(
  t: Translate,
  locale: Locale,
  ms: number,
  rounding: 'up' | 'down',
): string {
  const whole = Math.max(0, rounding === 'up' ? Math.ceil(ms / 1000) : Math.floor(ms / 1000));
  return t('firewater.time.clock', {
    minutes: formatNumber(locale, Math.floor(whole / 60)),
    seconds: formatNumber(locale, whole % 60, { minimumIntegerDigits: 2 }),
  });
}

/** "Level 2: Hold On", or "Level 2" for a level without a catalog name. */
export function levelTitle(t: Translate, levelIndex: number): string {
  const id = BUILT_IN_LEVELS[levelIndex]?.id;
  const names: Readonly<Record<string, FirewaterKey | undefined>> = LEVEL_NAME_KEYS;
  const nameKey = id === undefined ? undefined : names[id];
  const number = levelIndex + 1;
  return nameKey
    ? t('firewater.level.title', { number, name: t(nameKey) })
    : t('firewater.level.number', { number });
}

/**
 * The final summary's title. The host plays the levels in any order, so the last one can be cleared before the others:
 * "every level" only once each level has a clear in this room session.
 */
export function finishedTitle(t: Translate, clears: readonly ClearWire[]): string {
  const everyLevel = BUILT_IN_LEVELS.every((_, index) =>
    clears.some((clear) => clear.levelIndex === index),
  );
  return t(everyLevel ? 'firewater.summary.finishedTitle' : 'firewater.summary.lastLevelTitle');
}
