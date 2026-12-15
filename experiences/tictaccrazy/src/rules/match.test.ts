import { describe, expect, it } from 'vitest';

import { emptyBoard, type Board, type Cell, type Entry, type Team } from './board.js';
import {
  applyMove,
  blockedEntries,
  BOARD_SIZE,
  DEFAULT_FAST_TURN_SECONDS,
  DEFAULT_MOVE_LIMIT,
  isFastTurnSeconds,
  isValidMoveLimit,
  MAX_MISSED_TURNS,
  skipTurn,
  startMatch,
  startRefusal,
  turnOrder,
  type Match,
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

  it('refuses a match with only bots', () => {
    expect(startRefusal(['X', 'O'], 0)).toBe('NO_HUMAN_PLAYER');
    expect(startRefusal(['X', 'O'], 1)).toBeNull();
    expect(startRefusal(['X'], 0)).toBe('NOT_ENOUGH_PLAYERS');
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
    // X fills row 0 while O fills row 1, both alternating left and right (no third push in a row on one entry).
    const moves: [string, 'left' | 'right', number][] = [
      ['ana', 'left', 0],
      ['bia', 'left', 1],
      ['ana', 'right', 0],
      ['bia', 'right', 1],
      ['ana', 'left', 0],
      ['bia', 'left', 1],
    ];
    for (const [id, edge, row] of moves) {
      const result = applyMove(match, id, { edge, index: row });
      if (!result.ok) throw new Error(`refused ${id}`);
      match = result.match;
      expect(match.status).toBe('playing');
    }
    const last = applyMove(match, 'ana', { edge: 'right', index: 0 });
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

describe('limit of moves', () => {
  const rows = (...lines: string[]): Board =>
    lines
      .flatMap((line) => line.trim().split(/\s+/))
      .map((cell): Cell => (cell === '.' ? null : (cell as Cell)));
  const withBoard = (
    board: Board,
    movesLeft: { X: number; O: number } | null,
    turn: number,
    limit: number | null = 6,
  ) => ({ ...startMatch([ANA, BIA], 'X', BOARD_SIZE, 'classic', limit), board, movesLeft, turn });
  const play = (
    match: ReturnType<typeof withBoard>,
    id: string,
    edge: 'left' | 'top',
    index: number,
  ) => {
    const result = applyMove(match, id, { edge, index });
    if (!result.ok) throw new Error('expected the move to be accepted');
    return result.match;
  };

  it('accepts only even limits from 6 to 30, 10 by default', () => {
    expect([6, 10, 30].every((value) => isValidMoveLimit(value))).toBe(true);
    expect([0, 4, 5, 7, 8.5, 32, -6].some((value) => isValidMoveLimit(value))).toBe(false);
    expect(isValidMoveLimit(DEFAULT_MOVE_LIMIT)).toBe(true);
    expect(DEFAULT_MOVE_LIMIT).toBe(10);
  });

  it('gives each team the whole limit, and no counter without one', () => {
    expect(startMatch([ANA, BIA], 'X', BOARD_SIZE, 'classic', 8).movesLeft).toEqual({ X: 8, O: 8 });
    expect(startMatch([ANA, BIA], 'X').movesLeft).toBeNull();
    expect(startMatch([ANA, CAIO, BIA, DUDA], 'X', BOARD_SIZE, 'classic', 8).movesLeft).toEqual({
      X: 8,
      O: 8,
    });
  });

  it('counts a move against the team that made it', () => {
    const match = startMatch([ANA, BIA], 'X', BOARD_SIZE, 'classic', 6);
    const next = play(match, 'ana', 'left', 0);
    expect(next.movesLeft).toEqual({ X: 5, O: 6 });
    expect(play(next, 'bia', 'left', 1).movesLeft).toEqual({ X: 5, O: 5 });
  });

  it('counts a lost turn as a move of the team', () => {
    const match = startMatch([ANA, BIA], 'X', BOARD_SIZE, 'classic', 6);
    const skipped = skipTurn(match).match;
    expect(skipped.movesLeft).toEqual({ X: 5, O: 6 });
    expect(skipped.turn).toBe(1);
    expect(skipped.missed).toBe(1);
  });

  it('does not count a lost turn without a limit', () => {
    expect(skipTurn(startMatch([ANA, BIA], 'X')).match.movesLeft).toBeNull();
  });

  it('ends the match by the limit when a lost turn uses the last move of both teams', () => {
    const start = startMatch([ANA, BIA], 'X', BOARD_SIZE, 'classic', 6);
    const board = [...start.board];
    board[0] = 'X';
    const match = {
      ...start,
      board,
      movesLeft: { X: 1, O: 0 },
      order: start.order,
    };
    const result = skipTurn(match);
    expect(result.match).toMatchObject({
      status: 'finished',
      endedBy: 'limit',
      draw: false,
      winner: { winner: 'X', cells: [] },
      movesLeft: { X: 0, O: 0 },
    });
  });

  it('ends when the last team uses its last move; more marks on the board wins', () => {
    const board = rows('X X . .', 'X O . .', 'O . . .', '. . . .');
    const match = withBoard(board, { X: 0, O: 1 }, 1);
    // O pushes into the empty row 3: 3 marks each... X has 3, O has 2 + 1 = 3 would draw, so give X one more.
    const moreX = withBoard(rows('X X . .', 'X O . .', 'X . . .', 'O . . .'), { X: 0, O: 1 }, 1);
    const finished = play(moreX, 'bia', 'left', 1);
    expect(finished).toMatchObject({
      status: 'finished',
      endedBy: 'limit',
      draw: false,
      winner: { winner: 'X', cells: [] },
    });
    const drawn = play(match, 'bia', 'left', 3);
    expect(drawn).toMatchObject({ status: 'finished', endedBy: 'limit', draw: true, winner: null });
  });

  it('lets marks that fell off the board count: the push can change who leads', () => {
    // Full row 0 of X X X O pushed by O: the O at the far end falls and an O enters: still 1 O, 3 X.
    const board = rows('X X X O', '. . . .', '. . . .', '. . . .');
    const finished = play(withBoard(board, { X: 0, O: 1 }, 1), 'bia', 'left', 0);
    expect(finished.status).toBe('finished');
    expect(finished.board.filter((cell) => cell === 'O')).toHaveLength(1);
    expect(finished.winner?.winner).toBe('X');
  });

  it('keeps playing while any team has moves left', () => {
    const next = play(startMatch([ANA, BIA], 'X', BOARD_SIZE, 'classic', 6), 'ana', 'left', 0);
    expect(next.status).toBe('playing');
  });

  it('a line completed before the limit wins at once', () => {
    const board = rows('X X X .', 'O O . .', '. . . .', '. . . .');
    const finished = play(withBoard(board, { X: 3, O: 3 }, 0), 'ana', 'left', 3 - 3);
    expect(finished).toMatchObject({
      status: 'finished',
      endedBy: 'line',
      winner: { winner: 'X' },
    });
  });

  it('a team without moves is skipped while the other still has some', () => {
    const board = emptyBoard(4);
    const one = withBoard(board, { X: 0, O: 2 }, 1);
    const next = play(one, 'bia', 'left', 0);
    expect(next.movesLeft).toEqual({ X: 0, O: 1 });
    expect(next.turn).toBe(1);
    expect(skipTurn(next).match.turn).toBe(1);
  });

  describe('a push that aligns both teams', () => {
    const board = rows('X O O O', 'O X X X', '. . . .', '. . . .');
    const bothAligned = (movesLeft: { X: number; O: number }) =>
      play(withBoard(board, movesLeft, 1), 'bia', 'top', 0);

    it('goes to the team with more moves left', () => {
      expect(bothAligned({ X: 5, O: 4 })).toMatchObject({
        endedBy: 'line',
        winner: { winner: 'X', cells: [4, 5, 6, 7] },
      });
      expect(bothAligned({ X: 2, O: 4 }).winner?.winner).toBe('O');
    });

    it('goes to the team that pushed when the moves left are equal', () => {
      expect(bothAligned({ X: 3, O: 4 }).winner?.winner).toBe('O');
    });

    it('keeps the classic rule without a limit: the team that pushed wins', () => {
      const result = play(withBoard(board, null, 1, null), 'bia', 'top', 0);
      expect(result.winner?.winner).toBe('O');
    });
  });
});

describe('fast turns', () => {
  it('offers 3, 5 and 8 seconds, 8 by default', () => {
    expect([3, 5, 8].every(isFastTurnSeconds)).toBe(true);
    expect([0, 1, 2, 4, 10, 20].some(isFastTurnSeconds)).toBe(false);
    expect(DEFAULT_FAST_TURN_SECONDS).toBe(8);
  });
});

describe('no third move in a row on the same entry (push game)', () => {
  const left0 = { edge: 'left' as const, index: 0 };
  const top1 = { edge: 'top' as const, index: 1 };
  const play = (match: Match, id: string, entry: Entry): Match => {
    const result = applyMove(match, id, entry);
    if (!result.ok) throw new Error(result.reason);
    return result.match;
  };

  it('refuses the third move of a team on the same entry, even with the rival moving in between', () => {
    let match = startMatch([ANA, BIA], 'X', 5);
    match = play(match, ANA.id, left0);
    match = play(match, BIA.id, { edge: 'right', index: 4 });
    match = play(match, ANA.id, left0);
    match = play(match, BIA.id, { edge: 'right', index: 3 });
    expect(blockedEntries(match, 'X')).toEqual([left0]);
    expect(blockedEntries(match, 'O')).toEqual([]);
    expect(applyMove(match, ANA.id, left0)).toEqual({ ok: false, reason: 'REPEATED_ENTRY' });
  });

  it('lets the other team use that same entry', () => {
    let match = startMatch([ANA, BIA], 'X', 5);
    match = play(match, ANA.id, left0);
    match = play(match, BIA.id, left0);
    match = play(match, ANA.id, left0);
    match = play(match, BIA.id, left0);
    expect(blockedEntries(match, 'X')).toEqual([left0]);
    expect(blockedEntries(match, 'O')).toEqual([left0]);
    expect(applyMove(match, ANA.id, left0).ok).toBe(false);
  });

  it('counts again from one after another entry, and partners share the team count', () => {
    let match = startMatch([ANA, CAIO, BIA, DUDA], 'X', 5);
    // Order: Ana (X), Bia (O), Caio (X), Dan (O).
    match = play(match, ANA.id, left0);
    match = play(match, BIA.id, top1);
    match = play(match, CAIO.id, left0);
    expect(blockedEntries(match, 'X')).toEqual([left0]);
    match = play(match, DUDA.id, top1);
    expect(applyMove(match, ANA.id, left0)).toEqual({ ok: false, reason: 'REPEATED_ENTRY' });
    match = play(match, ANA.id, top1);
    expect(blockedEntries(match, 'X')).toEqual([]);
    expect(match.streak.X).toEqual({ entry: top1, count: 1 });
  });

  it('is not changed by a lost turn', () => {
    let match = startMatch([ANA, BIA], 'X', 5);
    match = play(match, ANA.id, left0);
    match = play(match, BIA.id, top1);
    match = play(match, ANA.id, left0);
    match = skipTurn(skipTurn(match).match).match;
    expect(blockedEntries(match, 'X')).toEqual([left0]);
  });
});

describe('the repetition rule gives way to the only defence', () => {
  const fromText = (text: string): Board =>
    text.split('').map((c): Cell => (c === '.' ? null : (c as Team)));
  /** An O to move with its streak on `entry` at the limit, on a 4 x 4 board written row by row. */
  const matchOn = (text: string, entry: Entry): Match => ({
    ...startMatch([ANA, BIA], 'O', 4),
    board: fromText(text),
    streak: { X: null, O: { entry, count: 2 } },
  });

  it('allows the blocked entry when every other move loses at once', () => {
    // X has three in column 2 and threatens the top; only a push from the right on row 1 takes that away.
    const right1 = { edge: 'right' as const, index: 1 };
    const match = matchOn('......XO..X...X.', right1);
    expect(blockedEntries(match, 'O')).toEqual([]);
    expect(applyMove(match, BIA.id, right1).ok).toBe(true);
    // The claim behind it: each of the other entries leaves X a winning push.
    for (const edge of ['left', 'right', 'top', 'bottom'] as const) {
      for (let index = 0; index < 4; index += 1) {
        if (edge === right1.edge && index === right1.index) continue;
        const after = applyMove(match, BIA.id, { edge, index });
        expect(after.ok).toBe(true);
        if (!after.ok) continue;
        const replies = (['left', 'right', 'top', 'bottom'] as const).flatMap((e) =>
          [0, 1, 2, 3].map((i) => applyMove(after.match, ANA.id, { edge: e, index: i })),
        );
        expect(replies.some((r) => r.ok && r.match.winner?.winner === 'X')).toBe(true);
      }
    }
  });

  it('still blocks the entry when another move defends too', () => {
    const bottom3 = { edge: 'bottom' as const, index: 3 };
    const match = matchOn('OX.OXXOO..X....X', bottom3);
    expect(blockedEntries(match, 'O')).toEqual([bottom3]);
    expect(applyMove(match, BIA.id, bottom3)).toEqual({ ok: false, reason: 'REPEATED_ENTRY' });
  });

  it('still blocks the entry when the rival threatens nothing', () => {
    const right1 = { edge: 'right' as const, index: 1 };
    expect(blockedEntries(matchOn('......XO........', right1), 'O')).toEqual([right1]);
  });
});

describe('the same position three times is a draw (push game)', () => {
  const e = (edge: Entry['edge'], index: number): Entry => ({ edge, index });
  // Ana (X) and Bia (O), Bia opens: the last four moves swing between two positions.
  const loop: [Seat, Entry][] = [
    [BIA, e('bottom', 3)],
    [ANA, e('bottom', 0)],
    [BIA, e('bottom', 2)],
    [ANA, e('bottom', 1)],
    [BIA, e('right', 3)],
    [ANA, e('left', 3)],
    [BIA, e('right', 3)],
    [ANA, e('left', 3)],
  ];
  const play = (moves: [Seat, Entry][]): Match => {
    let match = startMatch([ANA, BIA], 'O', 4);
    for (const [who, entry] of moves) {
      const result = applyMove(match, who.id, entry);
      if (!result.ok) throw new Error(result.reason);
      match = result.match;
    }
    return match;
  };

  it('keeps playing after the second time', () => {
    const match = play(loop.slice(0, 7));
    expect(match.status).toBe('playing');
  });

  it('ends in a draw the third time the board comes up with the same team to move', () => {
    const match = play(loop);
    expect(match.status).toBe('finished');
    expect(match.draw).toBe(true);
    expect(match.endedBy).toBe('repetition');
    expect(match.winner).toBeNull();
  });

  it('does not count a position that differs by the team to move or the moves left', () => {
    const limited = startMatch([ANA, BIA], 'O', 4, 'classic', 8);
    let match = limited;
    for (const [who, entry] of loop) {
      const result = applyMove(match, who.id, entry);
      if (!result.ok) throw new Error(result.reason);
      match = result.match;
    }
    // Every move spends from the limit, so no position can come back: the limit decides, not the repetition.
    expect(match.endedBy).not.toBe('repetition');
  });

  it('is not used in the Ghost game', () => {
    const ghost = startMatch([ANA, BIA], 'X', 4, 'classic', null, 'ghost');
    expect(ghost.positions).toEqual({});
  });
});
