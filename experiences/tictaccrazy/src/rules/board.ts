// Pure rules of the Tic-Tac-Crazy board (GDD section 2): pushing a mark in from an edge and finding the winner.
// No timers, DOM, randomness or I/O: the server and the UI call the same functions.

/** A team's mark. */
export type Team = 'X' | 'O';
/** A board cell: a team's mark or empty. */
export type Cell = Team | null;
/** Row-major cells of a `size` x `size` board: cell (row, col) is `board[row * size + col]`. */
export type Board = readonly Cell[];
/** The edge a mark is pushed in from. */
export type Edge = 'left' | 'right' | 'top' | 'bottom';

/**
 * One move: an edge and the row (`left`, `right`) or column (`top`, `bottom`) it enters, counted from 0 from the
 * top or from the left.
 */
export interface Entry {
  edge: Edge;
  index: number;
}

/** The marks of a winning line, in board order, and the team that owns the win. */
export interface WinResult {
  winner: Team;
  cells: number[];
}

/** How a mark enters: `classic` takes the entry cell and shifts the block; `sliding` travels to the last free cell. */
export type PushStyle = 'classic' | 'sliding';

/** Result of a push: the new board, the mark that left it, if any, and where the new mark landed. */
export interface PushResult {
  board: Board;
  fallen: Team | null;
  /** Whether marks that were already on the line moved. */
  shifted: boolean;
  /** Board index of the cell the new mark ended on. */
  landedAt: number;
}

const EDGES: readonly Edge[] = ['left', 'right', 'top', 'bottom'];
const SIZES = [3, 4, 5] as const;

/** Whether `size` is a supported board size (3, 4 or 5). */
function assertSize(size: number): void {
  if (!(SIZES as readonly number[]).includes(size))
    throw new RangeError(`Unsupported board size ${size}`);
}

/** A board with every cell empty. */
export function emptyBoard(size: number): Board {
  assertSize(size);
  return Array.from({ length: size * size }, () => null);
}

/** Every move available on a board of this size: `4 x size` entries, always legal. */
export function entriesFor(size: number): Entry[] {
  assertSize(size);
  return EDGES.flatMap((edge) => Array.from({ length: size }, (_, index) => ({ edge, index })));
}

/** Length of the winning line: 3 on a 3 x 3 board, 4 on 4 x 4 and 5 on 5 x 5, a whole row (GDD 2.4). */
export function winLengthFor(size: number): number {
  assertSize(size);
  return size === 3 ? 3 : size === 4 ? 4 : 5;
}

/** Indexes of the cells of the entry's line, ordered from the cell next to the edge to the far end. */
function lineOf(size: number, { edge, index }: Entry): number[] {
  if (!Number.isInteger(index) || index < 0 || index >= size)
    throw new RangeError(`Entry index ${index} out of range`);
  return Array.from({ length: size }, (_, step) => {
    switch (edge) {
      case 'left':
        return index * size + step;
      case 'right':
        return index * size + (size - 1 - step);
      case 'top':
        return step * size + index;
      case 'bottom':
        return (size - 1 - step) * size + index;
    }
  });
}

/**
 * Pushes `team`'s mark into the board (GDD 2.3, contiguous block; with the `sliding` style an entry cell that is
 * free sends the mark to the last free cell of the line instead). The mark takes the entry cell and the block of
 * occupied cells that follows it slides one cell on; the first empty cell absorbs the push. On a full line the mark
 * at the far end leaves the board. Returns a new board; the input is never changed.
 */
export function push(
  board: Board,
  size: number,
  team: Team,
  entry: Entry,
  style: PushStyle = 'classic',
): PushResult {
  assertSize(size);
  if (board.length !== size * size) throw new RangeError('Board does not match the size');
  const line = lineOf(size, entry);
  const next = [...board];
  const entryCell = line[0] as number;
  if (style === 'sliding' && board[entryCell] === null) {
    // The mark travels over the empty cells and stops before the first mark: nobody is pushed.
    let step = 0;
    while (step + 1 < line.length && board[line[step + 1] as number] === null) step += 1;
    const landedAt = line[step] as number;
    next[landedAt] = team;
    return { board: next, fallen: null, shifted: false, landedAt };
  }
  let carried: Cell = team;
  let fallen: Team | null = null;
  for (let step = 0; step < line.length; step += 1) {
    const at = line[step] as number;
    const current: Cell = board[at] ?? null;
    next[at] = carried;
    if (current === null) break;
    carried = current;
    if (step === line.length - 1) fallen = current;
  }
  return { board: next, fallen, shifted: board[entryCell] !== null, landedAt: entryCell };
}

/** Direction steps (row, column) searched for lines: right, down, down-right and down-left. */
const DIRECTIONS: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];

/**
 * Every maximal run of at least `length` equal marks along a row, column or diagonal. A run longer than `length`
 * is reported whole. Runs are listed in board order.
 */
export function findLines(
  board: Board,
  size: number,
  length: number,
): { team: Team; cells: number[] }[] {
  const lines: { team: Team; cells: number[] }[] = [];
  const at = (row: number, col: number): Cell =>
    row >= 0 && row < size && col >= 0 && col < size ? (board[row * size + col] ?? null) : null;
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      const team = at(row, col);
      if (team === null) continue;
      for (const [dr, dc] of DIRECTIONS) {
        // Start only at the first cell of a run, so each run is reported once.
        if (at(row - dr, col - dc) === team) continue;
        const cells: number[] = [];
        let r = row;
        let c = col;
        while (at(r, c) === team) {
          cells.push(r * size + c);
          r += dr;
          c += dc;
        }
        if (cells.length >= length) lines.push({ team, cells });
      }
    }
  }
  return lines;
}

/**
 * The winner after a push, or `null` when no team aligned. When both teams aligned at once, the team of whoever
 * pushed wins (GDD 2.4); when only the other team aligned, it wins.
 */
export function resolveWinner(board: Board, size: number, pusher: Team): WinResult | null {
  const lines = findLines(board, size, winLengthFor(size));
  const winning = lines.find((line) => line.team === pusher) ?? lines[0];
  return winning ? { winner: winning.team, cells: winning.cells } : null;
}
