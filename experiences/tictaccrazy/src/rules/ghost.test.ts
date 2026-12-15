import { describe, expect, it } from 'vitest';

import { emptyBoard, type Board, type Cell, type Team } from './board.js';
import { emptyCells, marksPerTeam, noMarks, placeMark, vanishingCell } from './ghost.js';
import {
  applyMove,
  applyPlace,
  clampMoveLimit,
  isValidMoveLimit,
  moveLimitRange,
  startMatch,
  type Match,
  type Seat,
} from './match.js';

const seat = (id: string, team: Team): Seat => ({ id, team });
const ANA = seat('ana', 'X');
const BIA = seat('bia', 'O');
const CAIO = seat('caio', 'X');
const DUDA = seat('duda', 'O');

const rows = (...lines: string[]): Board =>
  lines
    .flatMap((line) => line.trim().split(/\s+/))
    .map((cell): Cell => (cell === '.' ? null : (cell as Cell)));

/** A ghost match on 3 x 3 (4 marks per team) where `ana` opens. */
const ghost = (limit: number | null = null, seats = [ANA, BIA]) =>
  startMatch(seats, 'X', 3, 'classic', limit, 'ghost');

/** Four marks each on 3 x 3, no line for anyone: X on 0, 2, 7, 5 and O on 4, 6, 3, 8; `ana` is to place the fifth. */
const FOUR_EACH = [
  ['ana', 0],
  ['bia', 4],
  ['ana', 2],
  ['bia', 6],
  ['ana', 7],
  ['bia', 3],
  ['ana', 5],
  ['bia', 8],
] as const;

function place(match: Match, id: string, cell: number): Match {
  const result = applyPlace(match, id, cell);
  if (!result.ok) throw new Error(`expected the placement to be accepted: ${result.reason}`);
  return result.match;
}

describe('marks per team', () => {
  it('is the line that wins plus one', () => {
    expect([3, 4, 5].map(marksPerTeam)).toEqual([4, 5, 6]);
  });
});

describe('placeMark', () => {
  it('puts the mark in an empty cell and remembers the order', () => {
    const first = placeMark(emptyBoard(3), 3, 'X', noMarks(), 4);
    expect(first?.board[4]).toBe('X');
    expect(first?.marks.X).toEqual([4]);
    expect(first?.vanished).toBeNull();
    const second = placeMark(first?.board ?? [], 3, 'X', first?.marks ?? noMarks(), 0);
    expect(second?.marks.X).toEqual([4, 0]);
  });

  it('refuses a taken cell and a cell outside the board', () => {
    const board = rows('X . .', '. . .', '. . .');
    expect(placeMark(board, 3, 'O', noMarks(), 0)).toBeNull();
    expect(placeMark(board, 3, 'O', noMarks(), 9)).toBeNull();
    expect(placeMark(board, 3, 'O', noMarks(), -1)).toBeNull();
    expect(placeMark(board, 3, 'O', noMarks(), 1.5)).toBeNull();
  });

  it('makes the oldest mark of the team vanish when it places one more than the line', () => {
    let board: Board = emptyBoard(3);
    let marks = noMarks();
    for (const cell of [0, 2, 7]) {
      const next = placeMark(board, 3, 'X', marks, cell);
      board = next?.board ?? board;
      marks = next?.marks ?? marks;
    }
    // Three marks on 3 x 3 still leave room: the team keeps four.
    expect(vanishingCell(marks, 'X', 3)).toBeNull();
    const fourth = placeMark(board, 3, 'X', marks, 5);
    board = fourth?.board ?? board;
    marks = fourth?.marks ?? marks;
    expect(fourth?.vanished).toBeNull();
    expect(vanishingCell(marks, 'X', 3)).toBe(0);
    expect(vanishingCell(marks, 'O', 3)).toBeNull();
    const fifth = placeMark(board, 3, 'X', marks, 1);
    expect(fifth?.vanished).toBe(0);
    expect(fifth?.board[0]).toBeNull();
    expect(fifth?.board[1]).toBe('X');
    expect(fifth?.marks.X).toEqual([2, 7, 5, 1]);
  });

  it('keeps the marks of the other team', () => {
    const board = rows('X . X', '. O .', 'X . .');
    const marks = { X: [0, 2, 6], O: [4] };
    const next = placeMark(board, 3, 'X', marks, 8);
    expect(next?.board[4]).toBe('O');
    expect(next?.marks.O).toEqual([4]);
  });

  it('lists the empty cells', () => {
    expect(emptyCells(rows('X O .', '. . .', '. . X'))).toEqual([2, 3, 4, 5, 6, 7]);
  });
});

describe('applyPlace', () => {
  it('places the mark of the team of the turn and passes the turn', () => {
    const next = place(ghost(), 'ana', 4);
    expect(next.board[4]).toBe('X');
    expect(next.turn).toBe(1);
    expect(next.status).toBe('playing');
  });

  it('refuses a move out of turn, a taken cell, a finished match and the push game', () => {
    const match = ghost();
    expect(applyPlace(match, 'bia', 0)).toEqual({ ok: false, reason: 'NOT_YOUR_TURN' });
    const next = place(match, 'ana', 4);
    expect(applyPlace(next, 'bia', 4)).toEqual({ ok: false, reason: 'CELL_TAKEN' });
    expect(applyPlace({ ...next, status: 'finished' }, 'bia', 0)).toEqual({
      ok: false,
      reason: 'NOT_PLAYING',
    });
    const pushing = startMatch([ANA, BIA], 'X', 3);
    expect(applyPlace(pushing, 'ana', 0)).toEqual({ ok: false, reason: 'WRONG_GAME' });
    expect(applyMove(match, 'ana', { edge: 'left', index: 0 })).toEqual({
      ok: false,
      reason: 'WRONG_GAME',
    });
  });

  it('wins with a line of marks', () => {
    let match = ghost();
    for (const [id, cell] of [
      ['ana', 0],
      ['bia', 3],
      ['ana', 1],
      ['bia', 4],
      ['ana', 2],
    ] as const) {
      match = place(match, id, cell);
    }
    expect(match).toMatchObject({
      status: 'finished',
      endedBy: 'line',
      winner: { winner: 'X', cells: [0, 1, 2] },
    });
  });

  it('checks the line after the oldest mark vanished', () => {
    // X holds 0, 2, 7 and 5; placing 1 makes 0 vanish, so X ends with 2, 7, 5 and 1 and no line.
    let match = ghost();
    for (const [id, cell] of FOUR_EACH) match = place(match, id, cell);
    const result = applyPlace(match, 'ana', 1);
    expect(result.ok && result.vanished).toBe(0);
    expect(result.ok && result.match.board[0]).toBeNull();
    expect(result.ok && result.match.status).toBe('playing');
  });

  it('a vanished mark can be taken again', () => {
    let match = ghost();
    for (const [id, cell] of FOUR_EACH) match = place(match, id, cell);
    match = place(match, 'ana', 1);
    expect(match.board[0]).toBeNull();
    expect(applyPlace(match, 'bia', 0).ok).toBe(true);
  });

  it('in a pair the marks belong to the team: the oldest may be the partner’s', () => {
    // 4 x 4 keeps five marks. Order A, B, C, D: ana (X), bia (O), caio (X), duda (O). X marks: 0 (ana), 2 (caio),
    // 8 (ana), 13 (caio), 15 (ana); caio places the sixth and the oldest, ana's 0, vanishes.
    let match = startMatch([ANA, BIA, CAIO, DUDA], 'X', 4, 'classic', null, 'ghost');
    for (const [id, cell] of [
      ['ana', 0],
      ['bia', 5],
      ['caio', 2],
      ['duda', 7],
      ['ana', 8],
      ['bia', 10],
      ['caio', 13],
      ['duda', 12],
      ['ana', 15],
      ['bia', 3],
    ] as const) {
      match = place(match, id, cell);
    }
    const result = applyPlace(match, 'caio', 9);
    expect(result.ok && result.vanished).toBe(0);
    expect(result.ok && result.match.marks.X).toEqual([2, 8, 13, 15, 9]);
  });

  it('the vanished mark of the 4 x 4 board waits for the fifth mark and goes with the sixth', () => {
    let next = startMatch([ANA, BIA], 'X', 4, 'classic', null, 'ghost');
    for (const [id, cell] of [
      ['ana', 0],
      ['bia', 5],
      ['ana', 2],
      ['bia', 7],
      ['ana', 8],
      ['bia', 10],
      ['ana', 13],
      ['bia', 12],
    ] as const) {
      next = place(next, id, cell);
    }
    // Four marks of X on 4 x 4 still leave room for a fifth.
    expect(vanishingCell(next.marks, 'X', 4)).toBeNull();
    next = place(next, 'ana', 15);
    expect(vanishingCell(next.marks, 'X', 4)).toBe(0);
    expect(vanishingCell(next.marks, 'O', 4)).toBeNull();
  });
});

describe('the move limit in the Ghost game', () => {
  it('ends with equal marks as a draw', () => {
    // 2 moves each: X places 0 and 8, O places 4 and 2: 2 marks against 2.
    let match = ghost(2);
    for (const [id, cell] of [
      ['ana', 0],
      ['bia', 4],
      ['ana', 8],
      ['bia', 2],
    ] as const) {
      match = place(match, id, cell);
    }
    expect(match).toMatchObject({ status: 'finished', endedBy: 'limit', draw: true, winner: null });
  });

  it('still lets a line win before the limit', () => {
    let match = ghost(10);
    for (const [id, cell] of [
      ['ana', 0],
      ['bia', 3],
      ['ana', 1],
      ['bia', 4],
      ['ana', 2],
    ] as const) {
      match = place(match, id, cell);
    }
    expect(match).toMatchObject({ endedBy: 'line', winner: { winner: 'X' } });
  });

  it('accepts from 2 to 100 in the Ghost game and 6 to 30 when pushing', () => {
    expect([2, 10, 100].every((value) => isValidMoveLimit(value, 'ghost'))).toBe(true);
    expect([0, 1, 3, 102].some((value) => isValidMoveLimit(value, 'ghost'))).toBe(false);
    expect([2, 4, 32].some((value) => isValidMoveLimit(value, 'push'))).toBe(false);
    expect(moveLimitRange('ghost')).toEqual({ min: 2, max: 100 });
    expect(moveLimitRange('push')).toEqual({ min: 6, max: 30 });
  });

  it('brings a limit into the range of the game', () => {
    expect(clampMoveLimit(80, 'push')).toBe(30);
    expect(clampMoveLimit(2, 'push')).toBe(6);
    expect(clampMoveLimit(80, 'ghost')).toBe(80);
  });
});
