// Pure rules of the Arena (GDD decisions 59 and 60): more people than seats at the table. Two teams play; when a match
// ends the losing team goes to the end of the queue and the first people of the queue take its place and its side. The
// winning team stays, but at most `ARENA_MAX_STREAK` matches in a row, so nobody holds the table. A drawn match sends
// both teams out. When the queue is too short to replace a team, that team plays again. The ranking counts wins per
// person. Everything here works on participant ids; the server maps them to seats.
import type { Team } from './board.js';

/** The most matches in a row a team may win before it leaves the table too. */
export const ARENA_MAX_STREAK = 2;
/** How many people the ranking shows. */
export const RANKING_SIZE = 5;

export interface Arena {
  /** The people of each side, in seat order. */
  teams: Record<Team, string[]>;
  /** The people waiting, the next to play first. */
  queue: string[];
  /** Matches each team won in a row at the table. */
  streak: Record<Team, number>;
  /** Wins of each person since the arena opened. */
  wins: Record<string, number>;
  /** The teams that must leave the table before the next match, in the order they are replaced. */
  leaving: Team[];
}

const other = (team: Team): Team => (team === 'X' ? 'O' : 'X');

/** A new arena with the teams picked in the lobby and everyone else in the queue. */
export function startArena(
  teams: Record<Team, string[]>,
  queue: string[],
  wins: Record<string, number> = {},
): Arena {
  return {
    teams: { X: [...teams.X], O: [...teams.O] },
    queue: [...queue],
    streak: { X: 0, O: 0 },
    wins: { ...wins },
    leaving: [],
  };
}

/**
 * Counts a finished match: a win adds one win to each person of the winning team, and the loser must leave (the winner
 * too once it reached the streak limit). A draw has no winner and both teams must leave.
 */
export function recordResult(arena: Arena, winner: Team | null): Arena {
  if (!winner) {
    return { ...arena, streak: { X: 0, O: 0 }, leaving: ['X', 'O'] };
  }
  const loser = other(winner);
  const wins = { ...arena.wins };
  for (const id of arena.teams[winner]) wins[id] = (wins[id] ?? 0) + 1;
  const streak = { [winner]: arena.streak[winner] + 1, [loser]: 0 } as Record<Team, number>;
  const leaving: Team[] = streak[winner] >= ARENA_MAX_STREAK ? [loser, winner] : [loser];
  return { ...arena, wins, streak, leaving };
}

/**
 * Brings the next match's teams: each team that must leave goes to the end of the queue and is replaced by as many
 * people from the front of the queue as it had. A team the queue cannot replace stays and plays again.
 */
export function rotate(arena: Arena): Arena {
  const teams = { X: [...arena.teams.X], O: [...arena.teams.O] };
  const queue = [...arena.queue];
  const streak = { ...arena.streak };
  for (const side of arena.leaving) {
    const size = teams[side].length;
    streak[side] = 0;
    if (queue.length < size) continue;
    const entering = queue.splice(0, size);
    queue.push(...teams[side]);
    teams[side] = entering;
  }
  return { ...arena, teams, queue, streak, leaving: [] };
}

/** Someone arrived: they go to the end of the queue. */
export function joinQueue(arena: Arena, id: string): Arena {
  return arena.queue.includes(id) ? arena : { ...arena, queue: [...arena.queue, id] };
}

/** Someone left the room: they leave the table or the queue (the wins stay out of the ranking). */
export function leaveArena(arena: Arena, id: string): Arena {
  const wins = Object.fromEntries(Object.entries(arena.wins).filter(([person]) => person !== id));
  return {
    ...arena,
    teams: { X: arena.teams.X.filter((p) => p !== id), O: arena.teams.O.filter((p) => p !== id) },
    queue: arena.queue.filter((p) => p !== id),
    wins,
  };
}

/** The people with most wins, the first to reach the count ahead on a tie; nobody with no win. */
export function ranking(
  arena: Pick<Arena, 'wins'>,
  order: readonly string[] = Object.keys(arena.wins),
): { id: string; wins: number }[] {
  return order
    .filter((id) => (arena.wins[id] ?? 0) > 0)
    .map((id, at) => ({ id, wins: arena.wins[id] ?? 0, at }))
    .sort((a, b) => b.wins - a.wins || a.at - b.at)
    .slice(0, RANKING_SIZE)
    .map(({ id, wins }) => ({ id, wins }));
}
