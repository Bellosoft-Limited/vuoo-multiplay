// Pure helpers of the player screen, kept apart from the DOM so they can be tested alone: which entry the keys
// select next and which cells a move pushes.
import type { GamePublicState } from '../contracts.js';
import type { Edge } from '../rules/board.js';

/** An entry of the board: an edge and a row (`left`, `right`) or column (`top`, `bottom`). */
export interface Selection {
  edge: Edge;
  index: number;
}

export type NavigationKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

/**
 * Every entry once, clockwise from the top left: the top edge left to right, the right edge top to bottom, the
 * bottom edge right to left and the left edge bottom to top.
 */
export function entryRing(size: number): Selection[] {
  const indexes = Array.from({ length: size }, (_, index) => index);
  return [
    ...indexes.map((index) => ({ edge: 'top' as const, index })),
    ...indexes.map((index) => ({ edge: 'right' as const, index })),
    ...[...indexes].reverse().map((index) => ({ edge: 'bottom' as const, index })),
    ...[...indexes].reverse().map((index) => ({ edge: 'left' as const, index })),
  ];
}

/**
 * The entry the arrow key moves the mark to: right and down go to the next entry of the ring, left and up to the
 * previous one. With nothing selected the first entry is chosen.
 */
export function moveSelection(
  current: Selection | null,
  key: NavigationKey,
  size: number,
): Selection {
  const ring = entryRing(size);
  const first = ring[0] as Selection;
  if (!current) return first;
  const at = ring.findIndex(
    (entry) => entry.edge === current.edge && entry.index === current.index,
  );
  if (at < 0) return first;
  const step = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1;
  return ring[(at + step + ring.length) % ring.length] as Selection;
}

/**
 * The cell the arrow key moves the selection to in the Ghost game: one cell in that direction, wrapping around the
 * board. With nothing selected the first empty cell is chosen (the first cell if the board is full).
 */
export function moveCellSelection(
  current: number | null,
  key: NavigationKey,
  size: number,
  board: readonly (string | null)[],
): number {
  if (current === null) {
    const firstEmpty = board.findIndex((cell) => cell === null);
    return firstEmpty < 0 ? 0 : firstEmpty;
  }
  const row = Math.floor(current / size);
  const col = current % size;
  const wrap = (value: number) => (value + size) % size;
  if (key === 'ArrowLeft') return row * size + wrap(col - 1);
  if (key === 'ArrowRight') return row * size + wrap(col + 1);
  if (key === 'ArrowUp') return wrap(row - 1) * size + col;
  return wrap(row + 1) * size + col;
}

/** Indexes of the board cells the entry pushes: its row or its column, in board order. */
export function lineCells({ edge, index }: Selection, size: number): number[] {
  return Array.from({ length: size }, (_, step) =>
    edge === 'left' || edge === 'right' ? index * size + step : step * size + index,
  );
}

/** A sound effect of the game (GDD 5): a mark enters, a line is pushed, a mark falls off, a team wins. */
export type Effect = 'insert' | 'push' | 'fall' | 'win' | 'tick' | 'last' | 'timeUp';

/**
 * The sound of the countdown for the second now showing: a tick for each of the last `urgentAt` seconds and a higher
 * one for the very last, and a falling buzz when the time is up; none while more time is left.
 */
export function countdownEffect(seconds: number, urgentAt: number): Effect | null {
  if (seconds <= 0) return 'timeUp';
  if (seconds > urgentAt) return null;
  return seconds === 1 ? 'last' : 'tick';
}

/** The effects of the move just made, in the order they play; none when there is no move. */
export function effectsFor(
  state: Pick<GamePublicState, 'lastMove' | 'phase' | 'winner'>,
): Effect[] {
  const move = state.lastMove;
  if (!move) return [];
  const effects: Effect[] = [move.shifted ? 'push' : 'insert'];
  // A mark that fell off the line (push) or vanished (Ghost) makes the same low sound.
  if (move.fallen || move.vanished !== null) effects.push('fall');
  if (state.phase === 'finished' && state.winner) effects.push('win');
  return effects;
}
