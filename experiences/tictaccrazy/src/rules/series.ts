// Pure rules of a best-of-3 series (GDD 2.2 and decisions 5, 12 and 18): the first match is opened by a drawn team,
// the next ones alternate, and the first team to win two matches takes the series. Losing turns never changes who
// opens, and a match ended by inactivity or by someone leaving ends the whole series without a point (the caller
// simply drops the series).
import type { Team } from './board.js';

/** Matches a team must win to take the series. */
export const SERIES_WINS = 2;
/** Most matches a series can last: draws replay the match, so a series can run past three. */
export const SERIES_MAX_MATCHES = 5;
/** How long the score stays on screen before the next match starts by itself. */
export const NEXT_MATCH_MS = 10_000;

export type SeriesMode = 'single' | 'bestOf3' | 'arena';

export interface Series {
  wins: Record<Team, number>;
  /** Matches finished, with a winner or drawn. */
  played: number;
  /** The team that opens the match in progress (or the one just finished). */
  opener: Team;
}

const other = (team: Team): Team => (team === 'X' ? 'O' : 'X');

/** A new series whose first match is opened by `opener`. */
export function startSeries(opener: Team): Series {
  return { wins: { X: 0, O: 0 }, played: 0, opener };
}

/** The series with the match won by `team` counted. */
export function recordWin(series: Series, team: Team): Series {
  return {
    ...series,
    played: series.played + 1,
    wins: { ...series.wins, [team]: series.wins[team] + 1 },
  };
}

/** The series with a drawn match counted: it is played, but nobody scores. */
export function recordDraw(series: Series): Series {
  return { ...series, played: series.played + 1 };
}

/** The team that took the series: two wins, or more wins once the most matches were played. `null` otherwise. */
export function champion(series: Series): Team | null {
  if (series.wins.X >= SERIES_WINS) return 'X';
  if (series.wins.O >= SERIES_WINS) return 'O';
  if (series.played >= SERIES_MAX_MATCHES && series.wins.X !== series.wins.O) {
    return series.wins.X > series.wins.O ? 'X' : 'O';
  }
  return null;
}

/** Whether no more matches are played: a champion, or the most matches reached (a drawn series). */
export function seriesOver(series: Series): boolean {
  return champion(series) !== null || series.played >= SERIES_MAX_MATCHES;
}

/** The series moved on to its next match: the other team opens. */
export function nextMatch(series: Series): Series {
  return { ...series, opener: other(series.opener) };
}
