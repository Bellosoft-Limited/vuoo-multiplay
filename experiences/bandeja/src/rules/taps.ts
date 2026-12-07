// Pure rules of the tap game the skeleton keeps from the template: no timers, DOM or I/O. Time comes in as a parameter, so the tests fix it.
import type { RankingRow } from '../contracts.js';

/** Most taps a player may score inside any one-second window; beyond it the tap is refused. */
export const MAX_TAPS_PER_SECOND = 10;
/** Rows shown in the ranking. */
export const RANKING_SIZE = 10;

/**
 * Accepts a tap at `now` (server clock, ms) given the instants of the player's recent taps. Returns the new list of
 * recent instants, or `null` when the player already tapped `limit` times in the last second.
 */
export function acceptTap(
  recent: readonly number[],
  now: number,
  limit = MAX_TAPS_PER_SECOND,
): number[] | null {
  const kept = recent.filter((at) => now - at < 1000);
  if (kept.length >= limit) return null;
  return [...kept, now];
}

/** Most taps first; ties by nickname, so every screen shows the same order. */
export function rankingOf(rows: readonly RankingRow[], size = RANKING_SIZE): RankingRow[] {
  return [...rows]
    .sort((a, b) => b.taps - a.taps || a.nickname.localeCompare(b.nickname))
    .slice(0, size);
}
