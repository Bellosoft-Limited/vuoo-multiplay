import { describe, expect, it } from 'vitest';

import {
  emptyBoard,
  entriesFor,
  findLines,
  push,
  resolveWinner,
  winLengthFor,
  type Board,
  type Cell,
} from './board.js';

/** Builds a board from rows of space-separated cells: `X`, `O` or `.` (empty). */
function boardOf(...rows: string[]): { board: Board; size: number } {
  const cells = rows.map((row) => row.trim().split(/\s+/));
  const size = cells.length;
  for (const row of cells) expect(row).toHaveLength(size);
  const board = cells.flat().map((c): Cell => (c === '.' ? null : (c as Cell)));
  return { board, size };
}

/** Renders a board back to the same row format, to compare readable strings in the tests. */
function rowsOf(board: Board, size: number): string[] {
  const rows: string[] = [];
  for (let r = 0; r < size; r += 1) {
    rows.push(
      board
        .slice(r * size, (r + 1) * size)
        .map((c) => c ?? '.')
        .join(' '),
    );
  }
  return rows;
}

describe('emptyBoard and entriesFor', () => {
  it('builds a size x size board of empty cells', () => {
    expect(emptyBoard(4)).toHaveLength(16);
    expect(emptyBoard(4).every((c) => c === null)).toBe(true);
  });

  it.each([
    [3, 12],
    [4, 16],
    [5, 20],
  ])('offers 4 x size entries for a %i x %i board', (size, expected) => {
    expect(entriesFor(size)).toHaveLength(expected);
  });

  it('lists every edge once per row or column', () => {
    const entries = entriesFor(4);
    for (const edge of ['left', 'right', 'top', 'bottom'] as const) {
      expect(entries.filter((e) => e.edge === edge).map((e) => e.index)).toEqual([0, 1, 2, 3]);
    }
  });
});

describe('push (contiguous block, GDD 2.3)', () => {
  it('only inserts when the entry cell is empty and the line is empty', () => {
    const { board, size } = boardOf(
      '. . . . .',
      '. . . . .',
      '. . . . .',
      '. . . . .',
      '. . . . .',
    );
    const result = push(board, size, 'X', { edge: 'left', index: 0 });
    expect(rowsOf(result.board, size)[0]).toBe('X . . . .');
    expect(result.fallen).toBeNull();
  });

  it('slides the block one cell and the empty cell absorbs the push', () => {
    const { board, size } = boardOf(
      'X O . O .',
      '. . . . .',
      '. . . . .',
      '. . . . .',
      '. . . . .',
    );
    const result = push(board, size, 'X', { edge: 'left', index: 0 });
    expect(rowsOf(result.board, size)[0]).toBe('X X O O .');
    expect(result.fallen).toBeNull();
  });

  it('does not move marks that sit beyond the empty cell', () => {
    const { board, size } = boardOf(
      'O . X X .',
      '. . . . .',
      '. . . . .',
      '. . . . .',
      '. . . . .',
    );
    const result = push(board, size, 'X', { edge: 'left', index: 0 });
    expect(rowsOf(result.board, size)[0]).toBe('X O X X .');
  });

  it('drops the mark at the far end when the line is full', () => {
    const { board, size } = boardOf(
      'X O X O X',
      '. . . . .',
      '. . . . .',
      '. . . . .',
      '. . . . .',
    );
    const result = push(board, size, 'O', { edge: 'left', index: 0 });
    expect(rowsOf(result.board, size)[0]).toBe('O X O X O');
    expect(result.fallen).toBe('X');
  });

  it('reports the fallen mark of either team', () => {
    const { board, size } = boardOf('X X X', 'X X X', 'O O O');
    const result = push(board, size, 'X', { edge: 'bottom', index: 0 });
    expect(result.fallen).toBe('X');
    const other = push(board, size, 'X', { edge: 'top', index: 0 });
    expect(other.fallen).toBe('O');
  });

  it('pushes from the right edge towards the left', () => {
    const { board, size } = boardOf('. O X', '. . .', '. . .');
    const result = push(board, size, 'X', { edge: 'right', index: 0 });
    expect(rowsOf(result.board, size)[0]).toBe('O X X');
    expect(result.fallen).toBeNull();
  });

  it('pushes from the top edge downwards in the chosen column', () => {
    const { board, size } = boardOf('. X .', '. O .', '. . .');
    const result = push(board, size, 'O', { edge: 'top', index: 1 });
    expect(rowsOf(result.board, size)).toEqual(['. O .', '. X .', '. O .']);
  });

  it('pushes from the bottom edge upwards in the chosen column', () => {
    const { board, size } = boardOf('. . .', '. O .', '. X .');
    const result = push(board, size, 'X', { edge: 'bottom', index: 1 });
    expect(rowsOf(result.board, size)).toEqual(['. O .', '. X .', '. X .']);
  });

  it('numbers rows top to bottom and columns left to right', () => {
    const { board, size } = boardOf('. . .', '. . .', '. . .');
    const left = push(board, size, 'X', { edge: 'left', index: 2 });
    expect(rowsOf(left.board, size)).toEqual(['. . .', '. . .', 'X . .']);
    const right = push(board, size, 'O', { edge: 'right', index: 1 });
    expect(rowsOf(right.board, size)).toEqual(['. . .', '. . O', '. . .']);
    const top = push(board, size, 'X', { edge: 'top', index: 2 });
    expect(rowsOf(top.board, size)).toEqual(['. . X', '. . .', '. . .']);
    const bottom = push(board, size, 'O', { edge: 'bottom', index: 0 });
    expect(rowsOf(bottom.board, size)).toEqual(['. . .', '. . .', 'O . .']);
  });

  it('leaves other lines untouched and does not mutate the input board', () => {
    const { board, size } = boardOf('X O .', 'O X .', '. . .');
    const snapshot = [...board];
    const result = push(board, size, 'X', { edge: 'left', index: 0 });
    expect(board).toEqual(snapshot);
    expect(rowsOf(result.board, size).slice(1)).toEqual(['O X .', '. . .']);
  });

  it('rejects an entry index outside the board', () => {
    const { board, size } = boardOf('. . .', '. . .', '. . .');
    expect(() => push(board, size, 'X', { edge: 'left', index: 3 })).toThrow();
    expect(() => push(board, size, 'X', { edge: 'top', index: -1 })).toThrow();
  });

  it('rejects a board that does not match the size', () => {
    expect(() => push(emptyBoard(3), 4, 'X', { edge: 'left', index: 0 })).toThrow();
  });
});

describe('push with the sliding style', () => {
  const slide = (
    rows: string[],
    team: 'X' | 'O',
    edge: 'left' | 'right' | 'top' | 'bottom',
    index: number,
  ) => {
    const { board, size } = boardOf(...rows);
    const result = push(board, size, team, { edge, index }, 'sliding');
    return { rows: rowsOf(result.board, size), result };
  };

  it('slides through the empty cells to the last one', () => {
    const { rows, result } = slide(['. . . .', '. . . .', '. . . .', '. . . .'], 'X', 'left', 0);
    expect(rows[0]).toBe('. . . X');
    expect(result).toMatchObject({ fallen: null, shifted: false, landedAt: 3 });
  });

  it('stops before the first mark it meets and pushes nobody', () => {
    const { rows, result } = slide(['. . X .', '. . . .', '. . . .', '. . . .'], 'O', 'left', 0);
    expect(rows[0]).toBe('. O X .');
    expect(result).toMatchObject({ shifted: false, landedAt: 1 });
  });

  it('stays on the entry cell when the next cell is taken', () => {
    const { rows, result } = slide(['. X . .', '. . . .', '. . . .', '. . . .'], 'O', 'left', 0);
    expect(rows[0]).toBe('O X . .');
    expect(result).toMatchObject({ shifted: false, landedAt: 0 });
  });

  it('works from every edge', () => {
    const empty = ['. . . .', '. . . .', '. . . .', '. . . .'];
    expect(slide(empty, 'X', 'right', 1).rows[1]).toBe('X . . .');
    expect(slide(empty, 'X', 'top', 2).rows.map((row) => row.split(' ')[2])).toEqual([
      '.',
      '.',
      '.',
      'X',
    ]);
    expect(slide(empty, 'X', 'bottom', 0).rows[0]?.startsWith('X')).toBe(true);
    expect(slide(empty, 'X', 'bottom', 0).result.landedAt).toBe(0);
  });

  it('falls back to the classic push when the entry cell is taken', () => {
    const { rows, result } = slide(['O . X .', '. . . .', '. . . .', '. . . .'], 'X', 'left', 0);
    expect(rows[0]).toBe('X O X .');
    expect(result).toMatchObject({ fallen: null, shifted: true, landedAt: 0 });
  });

  it('drops the last mark of a full line, like the classic push', () => {
    const { rows, result } = slide(['X O X O', '. . . .', '. . . .', '. . . .'], 'O', 'left', 0);
    expect(rows[0]).toBe('O X O X');
    expect(result).toMatchObject({ fallen: 'O', shifted: true, landedAt: 0 });
  });

  it('does not touch the input board', () => {
    const { board, size } = boardOf('. . . .', '. . . .', '. . . .', '. . . .');
    const snapshot = [...board];
    push(board, size, 'X', { edge: 'left', index: 0 }, 'sliding');
    expect(board).toEqual(snapshot);
  });

  it('reports the classic push as shifted only when the entry cell was taken', () => {
    const empty = boardOf('. . . .', '. . . .', '. . . .', '. . . .');
    expect(push(empty.board, empty.size, 'X', { edge: 'left', index: 0 })).toMatchObject({
      shifted: false,
      landedAt: 0,
    });
    const taken = boardOf('X . . .', '. . . .', '. . . .', '. . . .');
    expect(push(taken.board, taken.size, 'X', { edge: 'left', index: 0 })).toMatchObject({
      shifted: true,
      landedAt: 0,
    });
  });
});

describe('winLengthFor', () => {
  it.each([
    [3, 3],
    [4, 4],
    [5, 5],
  ])('uses a line of %i x %i boards with length %i', (size, length) => {
    expect(winLengthFor(size)).toBe(length);
  });

  it('refuses unsupported sizes', () => {
    expect(() => winLengthFor(2)).toThrow();
    expect(() => winLengthFor(6)).toThrow();
  });
});

describe('findLines', () => {
  it('finds a horizontal line', () => {
    const { board, size } = boardOf('X X X X', '. . . .', '. . . .', '. . . .');
    expect(findLines(board, size, 4)).toEqual([{ team: 'X', cells: [0, 1, 2, 3] }]);
  });

  it('finds a vertical line', () => {
    const { board, size } = boardOf('. O . .', '. O . .', '. O . .', '. O . .');
    expect(findLines(board, size, 4)).toEqual([{ team: 'O', cells: [1, 5, 9, 13] }]);
  });

  it('finds both diagonals', () => {
    const down = boardOf('X . . .', '. X . .', '. . X .', '. . . X');
    expect(findLines(down.board, down.size, 4)).toEqual([{ team: 'X', cells: [0, 5, 10, 15] }]);
    const up = boardOf('. . . O', '. . O .', '. O . .', 'O . . .');
    expect(findLines(up.board, up.size, 4)).toEqual([{ team: 'O', cells: [3, 6, 9, 12] }]);
  });

  it('finds a line of 5 that fills a row of a 5 x 5 board', () => {
    const { board, size } = boardOf(
      'X X X X X',
      '. . . . .',
      '. . . . .',
      '. . . . .',
      '. . . . .',
    );
    expect(findLines(board, size, 5)).toEqual([{ team: 'X', cells: [0, 1, 2, 3, 4] }]);
  });

  it('finds a line of 5 on the diagonal of a 5 x 5 board', () => {
    const { board, size } = boardOf(
      'O . . . .',
      '. O . . .',
      '. . O . .',
      '. . . O .',
      '. . . . O',
    );
    expect(findLines(board, size, 5)).toEqual([{ team: 'O', cells: [0, 6, 12, 18, 24] }]);
  });

  it('finds a line of 3 on a 3 x 3 board', () => {
    const { board, size } = boardOf('. . .', 'O O O', '. . .');
    expect(findLines(board, size, 3)).toEqual([{ team: 'O', cells: [3, 4, 5] }]);
  });

  it('ignores runs shorter than the length and runs broken by another mark', () => {
    const { board, size } = boardOf('X X O X', 'X . . .', 'X . . .', '. . . .');
    expect(findLines(board, size, 4)).toEqual([]);
  });

  it('returns nothing for an empty board', () => {
    expect(findLines(emptyBoard(4), 4, 4)).toEqual([]);
  });
});

describe('resolveWinner', () => {
  it('returns null when nobody aligned', () => {
    const { board, size } = boardOf('X X O O', 'O O X X', 'X X O O', 'O O X X');
    expect(resolveWinner(board, size, 'X')).toBeNull();
  });

  it('returns the team and the cells of the winning line', () => {
    const { board, size } = boardOf('X X X X', '. . . .', '. . . .', '. . . .');
    expect(resolveWinner(board, size, 'O')).toEqual({ winner: 'X', cells: [0, 1, 2, 3] });
  });

  it('gives the win to the opponent when the push aligned only the other team', () => {
    const { board, size } = boardOf('O O O O', '. . . .', '. . . .', '. . . .');
    expect(resolveWinner(board, size, 'X')).toEqual({ winner: 'O', cells: [0, 1, 2, 3] });
  });

  it('gives the win to the team that pushed when both teams aligned', () => {
    const { board, size } = boardOf('X X X X', 'O O O O', '. . . .', '. . . .');
    expect(resolveWinner(board, size, 'O')).toEqual({ winner: 'O', cells: [4, 5, 6, 7] });
    expect(resolveWinner(board, size, 'X')).toEqual({ winner: 'X', cells: [0, 1, 2, 3] });
  });

  it('uses the length of the board size', () => {
    const three = boardOf('O O O', '. . .', '. . .');
    expect(resolveWinner(three.board, three.size, 'X')?.winner).toBe('O');
    const five = boardOf('X X X . .', '. . . . .', '. . . . .', '. . . . .', '. . . . .');
    expect(resolveWinner(five.board, five.size, 'X')).toBeNull();
    // Four in a row is not enough on a 5 x 5 board: only a whole line wins.
    const four = boardOf('X X X X .', '. . . . .', '. . . . .', '. . . . .', '. . . . .');
    expect(resolveWinner(four.board, four.size, 'X')).toBeNull();
    const full = boardOf('X X X X X', '. . . . .', '. . . . .', '. . . . .', '. . . . .');
    expect(resolveWinner(full.board, full.size, 'O')).toEqual({
      winner: 'X',
      cells: [0, 1, 2, 3, 4],
    });
  });
});

describe('a full move: push then resolve', () => {
  it('lets a push dismantle a line', () => {
    const { board, size } = boardOf('X X X X', '. . . .', '. . . .', '. . . .');
    expect(resolveWinner(board, size, 'O')?.winner).toBe('X');
    // O pushes down column 1: the X of the line slides to row 1 and the line breaks.
    const { board: after } = push(board, size, 'O', { edge: 'top', index: 1 });
    expect(rowsOf(after, size).slice(0, 2)).toEqual(['X O X X', '. X . .']);
    expect(resolveWinner(after, size, 'O')).toBeNull();
  });
});
