// Cup scoring (GDD §14): the points a round gives each car and the order of the standings. Pure; the race state
// machine in `race.ts` keeps the standings and calls these when a round finishes.
import { CUP_POINTS } from '../contracts.js';

/** Points for a race position (from 1, shared on ties); 0 for a car whose player left the room during the round. */
export function roundPoints(position: number, left: boolean): number {
  if (left) return 0;
  return CUP_POINTS[position - 1] ?? 0;
}

/** What the order of the standings needs of a line: the points of each round raced (`null`: not raced). */
export interface StandingScore {
  readonly rounds: readonly (number | null)[];
}

export function totalPoints(score: StandingScore): number {
  return score.rounds.reduce<number>((sum, points) => sum + (points ?? 0), 0);
}

/**
 * Compares two lines: more points first, then countback (more wins, then more second places, and so on; a place is
 * known by the points it gives). Zero when they are level, so they share a position.
 */
export function compareStandings(a: StandingScore, b: StandingScore): number {
  const byTotal = totalPoints(b) - totalPoints(a);
  if (byTotal !== 0) return byTotal;
  for (const value of CUP_POINTS) {
    const count = (score: StandingScore) =>
      score.rounds.filter((points) => points === value).length;
    const byCount = count(b) - count(a);
    if (byCount !== 0) return byCount;
  }
  return 0;
}

/**
 * The standings in order with their positions; lines that compare level share a position (1, 1, 3). The sort is
 * stable, so level lines keep the order they came in.
 */
export function rankStandings<T extends StandingScore>(
  standings: readonly T[],
): { standing: T; position: number }[] {
  const sorted = [...standings].sort(compareStandings);
  const ranked: { standing: T; position: number }[] = [];
  sorted.forEach((standing, index) => {
    const previous = ranked[index - 1];
    const position =
      previous && compareStandings(previous.standing, standing) === 0
        ? previous.position
        : index + 1;
    ranked.push({ standing, position });
  });
  return ranked;
}
