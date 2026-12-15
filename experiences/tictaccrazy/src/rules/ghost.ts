// Pure rules of the Ghost game (GDD decisions 37 to 41 and 65): a mark goes into an empty cell, and a team keeps one
// more mark than the line it needs (4 on 3 x 3, 5 on 4 x 4, 6 on 5 x 5). Placing one more makes the team's oldest mark
// vanish.
// In pairs the marks belong to the team, so the one that vanishes may be the partner's.
import { winLengthFor, type Board, type Team } from './board.js';

/** The games the host can pick in the lobby: pushing the line, marks that vanish, or pushing with powers. */
export const GAME_KINDS = ['push', 'ghost', 'powers'] as const;
export type GameKind = (typeof GAME_KINDS)[number];

/** How many marks a team keeps on a board of `size`: the line it needs plus one. */
export const marksPerTeam = (size: number): number => winLengthFor(size) + 1;

/** Cells of each team in the order they were placed, the oldest first. */
export type Marks = Record<Team, readonly number[]>;

export const noMarks = (): Marks => ({ X: [], O: [] });

export interface Placement {
  board: Board;
  marks: Marks;
  /** The cell whose mark vanished, or `null` while the team still has room. */
  vanished: number | null;
}

/** The cell that vanishes when `team` places its next mark, or `null` while it has room for another one. */
export function vanishingCell(marks: Marks, team: Team, size: number): number | null {
  const own = marks[team];
  return own.length >= marksPerTeam(size) ? (own[0] ?? null) : null;
}

/**
 * Places the mark of `team` in `cell`; with the team at its limit the oldest mark vanishes first-in, first-out.
 * Returns `null` when the cell is outside the board or taken.
 */
export function placeMark(
  board: Board,
  size: number,
  team: Team,
  marks: Marks,
  cell: number,
): Placement | null {
  if (!Number.isInteger(cell) || cell < 0 || cell >= size * size || board[cell] !== null) {
    return null;
  }
  const vanished = vanishingCell(marks, team, size);
  const next = board.map((value, at) => {
    if (at === cell) return team;
    return at === vanished ? null : value;
  });
  const own = [...marks[team], cell].filter((at) => at !== vanished);
  return { board: next, marks: { ...marks, [team]: own }, vanished };
}

/** Every empty cell, in board order. */
export const emptyCells = (board: Board): number[] =>
  board.flatMap((cell, at) => (cell === null ? [at] : []));
