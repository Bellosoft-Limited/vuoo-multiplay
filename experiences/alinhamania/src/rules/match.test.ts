import { describe, expect, it } from 'vitest';

import { type Team } from './board.js';
import {
  applyMove,
  BOARD_SIZE,
  MAX_MISSED_TURNS,
  skipTurn,
  startMatch,
  startRefusal,
  turnOrder,
  type Seat,
} from './match.js';

const seat = (id: string, team: Team): Seat => ({ id, team });
const ANA = seat('ana', 'X');
const BIA = seat('bia', 'O');
const CAIO = seat('caio', 'X');
const DUDA = seat('duda', 'O');

describe('startRefusal', () => {
  it('allows one against one and two against two', () => {
    expect(startRefusal(['X', 'O'])).toBeNull();
    expect(startRefusal(['X', 'X', 'O', 'O'])).toBeNull();
  });

  it('refuses a lobby without a player on each side', () => {
    expect(startRefusal([])).toBe('NOT_ENOUGH_PLAYERS');
    expect(startRefusal(['X'])).toBe('NOT_ENOUGH_PLAYERS');
    expect(startRefusal(['O', 'O'])).toBe('NOT_ENOUGH_PLAYERS');
  });

  it('refuses unbalanced sides', () => {
    expect(startRefusal(['X', 'X', 'O'])).toBe('UNBALANCED_SIDES');
    expect(startRefusal(['X', 'O', 'O', 'O'])).toBe('UNBALANCED_SIDES');
  });
});

describe('turnOrder', () => {
  it('alternates the teams starting with the chosen one (1 against 1)', () => {
    expect(turnOrder([ANA, BIA], 'X').map((s) => s.id)).toEqual(['ana', 'bia']);
    expect(turnOrder([ANA, BIA], 'O').map((s) => s.id)).toEqual(['bia', 'ana']);
  });

  it('alternates A, B, A, B across two pairs, keeping seat order inside each team', () => {
    const seats = [ANA, BIA, CAIO, DUDA];
    expect(turnOrder(seats, 'X').map((s) => s.id)).toEqual(['ana', 'bia', 'caio', 'duda']);
    expect(turnOrder(seats, 'O').map((s) => s.id)).toEqual(['bia', 'ana', 'duda', 'caio']);
  });
});

describe('startMatch', () => {
  it('starts on an empty 4 x 4 board with the first team to move', () => {
    const match = startMatch([ANA, BIA], 'O');
    expect(match.size).toBe(BOARD_SIZE);
    expect(match.board.every((cell) => cell === null)).toBe(true);
    expect(match.status).toBe('playing');
    expect(match.order[match.turn]).toEqual(BIA);
  });

  it('refuses sides that cannot start', () => {
    expect(() => startMatch([ANA], 'X')).toThrow();
    expect(() => startMatch([ANA, CAIO, BIA], 'X')).toThrow();
  });
});

describe('applyMove', () => {
  it('pushes the mark of the actor team and passes the turn', () => {
    const match = startMatch([ANA, BIA], 'X');
    const result = applyMove(match, 'ana', { edge: 'left', index: 0 });
    if (!result.ok) throw new Error('expected the move to be accepted');
    expect(result.match.board[0]).toBe('X');
    expect(result.match.order[result.match.turn]).toEqual(BIA);
    expect(result.fallen).toBeNull();
    expect(match.board[0]).toBeNull();
  });

  it('plays the sliding style the match was started with', () => {
    const match = startMatch([ANA, BIA], 'X', BOARD_SIZE, 'sliding');
    expect(match.pushStyle).toBe('sliding');
    const result = applyMove(match, 'ana', { edge: 'left', index: 0 });
    if (!result.ok) throw new Error('expected the move to be accepted');
    expect(result.match.board[3]).toBe('X');
    expect(result).toMatchObject({ shifted: false, landedAt: 3 });
  });

  it('plays the classic style by default', () => {
    const match = startMatch([ANA, BIA], 'X');
    expect(match.pushStyle).toBe('classic');
  });

  it('refuses a move from someone who is not the player of the turn', () => {
    const match = startMatch([ANA, BIA], 'X');
    expect(applyMove(match, 'bia', { edge: 'left', index: 0 })).toEqual({
      ok: false,
      reason: 'NOT_YOUR_TURN',
    });
    expect(applyMove(match, 'nobody', { edge: 'left', index: 0 })).toEqual({
      ok: false,
      reason: 'NOT_YOUR_TURN',
    });
  });

  it('finishes the match with the winner and the winning cells', () => {
    let match = startMatch([ANA, BIA], 'X');
    // X fills row 0 from the left while O fills row 1.
    const moves: [string, number][] = [
      ['ana', 0],
      ['bia', 1],
      ['ana', 0],
      ['bia', 1],
      ['ana', 0],
      ['bia', 1],
    ];
    for (const [id, row] of moves) {
      const result = applyMove(match, id, { edge: 'left', index: row });
      if (!result.ok) throw new Error(`refused ${id}`);
      match = result.match;
      expect(match.status).toBe('playing');
    }
    const last = applyMove(match, 'ana', { edge: 'left', index: 0 });
    if (!last.ok) throw new Error('expected the last move to be accepted');
    expect(last.match.status).toBe('finished');
    expect(last.match.winner).toEqual({ winner: 'X', cells: [0, 1, 2, 3] });
  });

  it('gives the win to the opponent when the push aligned only the other team', () => {
    // X pushes into row 2 from the left: the O of that row slides into column 1 and completes O's column.
    const start = startMatch([ANA, BIA], 'X');
    const match = {
      ...start,
      board: [
        ...[null, 'O', null, null],
        ...[null, 'O', null, null],
        ...['O', null, null, null],
        ...[null, 'O', null, null],
      ] as typeof start.board,
    };
    const result = applyMove(match, 'ana', { edge: 'left', index: 2 });
    if (!result.ok) throw new Error('expected the move to be accepted');
    expect(result.match.status).toBe('finished');
    expect(result.match.winner).toEqual({ winner: 'O', cells: [1, 5, 9, 13] });
  });

  it('refuses any move once the match is finished', () => {
    const match = { ...startMatch([ANA, BIA], 'X'), status: 'finished' as const };
    expect(applyMove(match, 'ana', { edge: 'left', index: 0 })).toEqual({
      ok: false,
      reason: 'NOT_PLAYING',
    });
  });
});

describe('skipTurn (the player ran out of time)', () => {
  it('passes the turn without touching the board and counts the missed turn', () => {
    const match = startMatch([ANA, BIA], 'X');
    const result = skipTurn(match);
    expect(result.abandoned).toBe(false);
    expect(result.match.board).toEqual(match.board);
    expect(result.match.order[result.match.turn]).toEqual(BIA);
    expect(result.match.missed).toBe(1);
    expect(match.missed).toBe(0);
  });

  it('abandons the match on the third missed turn in a row, whichever team missed', () => {
    let match = startMatch([ANA, BIA], 'X');
    for (let missed = 1; missed < MAX_MISSED_TURNS; missed += 1) {
      const result = skipTurn(match);
      expect(result.abandoned).toBe(false);
      match = result.match;
    }
    expect(skipTurn(match).abandoned).toBe(true);
  });

  it('resets the count when a player moves', () => {
    let match = skipTurn(startMatch([ANA, BIA], 'X')).match;
    expect(match.missed).toBe(1);
    const moved = applyMove(match, 'bia', { edge: 'left', index: 0 });
    if (!moved.ok) throw new Error('expected the move to be accepted');
    match = moved.match;
    expect(match.missed).toBe(0);
  });

  it('does nothing to a finished match', () => {
    const match = { ...startMatch([ANA, BIA], 'X'), status: 'finished' as const };
    const result = skipTurn(match);
    expect(result.match).toBe(match);
    expect(result.abandoned).toBe(false);
  });
});
