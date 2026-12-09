import { describe, expect, it } from 'vitest';

import { type Board, type Cell, type Entry, type Team } from './board.js';
import { applyMove, applyPower, startMatch, type Match } from './match.js';
import { POWERS, drawPowers, powerCost, type PowerUse } from './powers.js';

const rows = (...lines: string[]): Board =>
  lines
    .flatMap((line) => line.trim().split(/\s+/))
    .map((cell): Cell => (cell === '.' ? null : (cell as Cell)));

const ANA = { id: 'ana', team: 'X' as Team };
const BIA = { id: 'bia', team: 'O' as Team };

/** A 4 x 4 Powers match with Ana (X) to move holding `x` and Bia (O) holding `o`. */
const powersMatch = (
  x: (typeof POWERS)[number],
  o: (typeof POWERS)[number],
  board: Board = rows('. . . .', '. . . .', '. . . .', '. . . .'),
  limit: number | null = null,
): Match => ({
  ...startMatch([ANA, BIA], 'X', 4, 'classic', limit, 'powers', { X: x, O: o }),
  board,
});

const left = (index: number): Entry => ({ edge: 'left', index });

describe('drawPowers', () => {
  it('gives the two teams different powers, from the list', () => {
    for (let a = 0; a < 10; a += 1) {
      for (let b = 0; b < 10; b += 1) {
        const draws = [a / 10, b / 10, (a + b) / 20];
        let at = 0;
        const powers = drawPowers(() => draws[at++ % 3] as number);
        expect(POWERS).toContain(powers.X);
        expect(POWERS).toContain(powers.O);
        expect(powers.X).not.toBe(powers.O);
      }
    }
  });

  it('can give any power to any team', () => {
    const seen = new Set<string>();
    for (let a = 0; a < 20; a += 1) {
      for (let b = 0; b < 20; b += 1) {
        const draws = [a / 20, b / 20, a / 20];
        let at = 0;
        const powers = drawPowers(() => draws[at++ % 3] as number);
        seen.add(`X:${powers.X}`).add(`O:${powers.O}`);
      }
    }
    expect(seen.size).toBe(6);
  });
});

describe('the Powers game', () => {
  it('starts with the powers drawn and none used, and needs them to start', () => {
    const match = powersMatch('remove', 'swap');
    expect(match.powers).toEqual({
      X: { power: 'remove', used: false },
      O: { power: 'swap', used: false },
    });
    expect(startMatch([ANA, BIA], 'X').powers).toBeNull();
    expect(() => startMatch([ANA, BIA], 'X', 4, 'classic', null, 'powers')).toThrow();
  });

  it('still lets a team push normally, and refuses the power in the other games', () => {
    const match = powersMatch('remove', 'swap');
    expect(applyMove(match, 'ana', left(0)).ok).toBe(true);
    const push = startMatch([ANA, BIA], 'X');
    expect(applyPower(push, 'ana', { power: 'remove', cell: 0 })).toEqual({
      ok: false,
      reason: 'NO_POWER',
    });
  });

  describe('remove', () => {
    const board = rows('O . . .', '. X . .', '. . . .', '. . . .');

    it('takes a rival mark off the board, spends the power and passes the turn', () => {
      const result = applyPower(powersMatch('remove', 'swap', board), 'ana', {
        power: 'remove',
        cell: 0,
      });
      if (!result.ok) throw new Error(result.reason);
      expect(result.match.board[0]).toBeNull();
      expect(result.match.board[5]).toBe('X');
      expect(result.match.powers?.X.used).toBe(true);
      expect(result.match.powers?.O.used).toBe(false);
      expect(result.match.turn).toBe(1);
    });

    it('refuses an empty cell, a mark of its own team and a cell off the board', () => {
      const match = powersMatch('remove', 'swap', board);
      for (const cell of [2, 5, 16, -1]) {
        expect(applyPower(match, 'ana', { power: 'remove', cell })).toEqual({
          ok: false,
          reason: 'BAD_TARGET',
        });
      }
    });
  });

  describe('swap', () => {
    it('swaps an X and an O, and can complete a line for the mover', () => {
      // X X . O: swapping cell 2 (empty) is refused, but cells 3 (O) and 4 (X below) trade places.
      const board = rows('X X X O', 'X . . .', '. . . .', '. . . .');
      const result = applyPower(powersMatch('swap', 'remove', board), 'ana', {
        power: 'swap',
        cells: [3, 4],
      });
      if (!result.ok) throw new Error(result.reason);
      expect(result.match.board[3]).toBe('X');
      expect(result.match.board[4]).toBe('O');
      expect(result.match.status).toBe('finished');
      expect(result.match.winner).toEqual({ winner: 'X', cells: [0, 1, 2, 3] });
    });

    it('refuses two marks of the same team, an empty cell, the same cell twice', () => {
      const board = rows('X X . O', '. . . .', '. . . .', '. . . .');
      const match = powersMatch('swap', 'remove', board);
      for (const cells of [
        [0, 1],
        [0, 2],
        [3, 3],
        [0, 99],
      ] as [number, number][]) {
        expect(applyPower(match, 'ana', { power: 'swap', cells })).toEqual({
          ok: false,
          reason: 'BAD_TARGET',
        });
      }
    });

    it('gives the win to the team with more moves left when the swap aligns both teams', () => {
      // Swapping cells 0 and 4 makes row 0 all O and row 1 all X at once. The swap spends a move of X, so O has more
      // moves left and wins; without a limit the mover wins a tie.
      const board = rows('X O O O', 'O X X X', '. . . .', '. . . .');
      const limited = applyPower(powersMatch('swap', 'remove', board, 6), 'ana', {
        power: 'swap',
        cells: [0, 4],
      });
      if (!limited.ok) throw new Error(limited.reason);
      expect(limited.match.winner?.winner).toBe('O');
      const free = applyPower(powersMatch('swap', 'remove', board), 'ana', {
        power: 'swap',
        cells: [0, 4],
      });
      if (!free.ok) throw new Error(free.reason);
      expect(free.match.winner?.winner).toBe('X');
    });
  });

  describe('double', () => {
    it('pushes through two different entries in one turn', () => {
      const result = applyPower(powersMatch('double', 'swap'), 'ana', {
        power: 'double',
        entries: [left(0), left(1)],
      });
      if (!result.ok) throw new Error(result.reason);
      expect(result.match.board[0]).toBe('X');
      expect(result.match.board[4]).toBe('X');
      expect(result.match.turn).toBe(1);
      expect(result.match.streak.X?.entry).toEqual(left(1));
    });

    it('refuses the same entry twice and an entry the team already used twice in a row', () => {
      const match = powersMatch('double', 'swap');
      expect(applyPower(match, 'ana', { power: 'double', entries: [left(0), left(0)] })).toEqual({
        ok: false,
        reason: 'BAD_TARGET',
      });
      const blocked: Match = {
        ...match,
        streak: { ...match.streak, X: { entry: left(2), count: 2 } },
      };
      expect(applyPower(blocked, 'ana', { power: 'double', entries: [left(2), left(1)] })).toEqual({
        ok: false,
        reason: 'REPEATED_ENTRY',
      });
    });

    it('can win with the second push', () => {
      const board = rows('X X X .', '. . . .', '. . . .', '. . . .');
      const result = applyPower(powersMatch('double', 'swap', board), 'ana', {
        power: 'double',
        entries: [{ edge: 'top', index: 3 }, left(0)],
      });
      if (!result.ok) throw new Error(result.reason);
      expect(result.match.board.slice(0, 4)).toEqual(['X', 'X', 'X', 'X']);
      expect(result.match.status).toBe('finished');
    });
  });

  describe('use once, own power, own turn', () => {
    it('refuses a second use, another power than the team holds and a player out of turn', () => {
      const board = rows('O . . .', '. X . .', '. . . .', '. . . .');
      const used = applyPower(powersMatch('remove', 'remove', board), 'ana', {
        power: 'remove',
        cell: 0,
      });
      if (!used.ok) throw new Error(used.reason);
      const again: Match = { ...used.match, turn: 0 };
      expect(applyPower(again, 'ana', { power: 'remove', cell: 0 })).toEqual({
        ok: false,
        reason: 'NO_POWER',
      });
      const match = powersMatch('remove', 'swap', board);
      const other: PowerUse = { power: 'swap', cells: [0, 5] };
      expect(applyPower(match, 'ana', other)).toEqual({ ok: false, reason: 'NO_POWER' });
      expect(applyPower(match, 'bia', { power: 'swap', cells: [0, 5] })).toEqual({
        ok: false,
        reason: 'NOT_YOUR_TURN',
      });
    });
  });

  describe('with a limit of moves', () => {
    it('spends one move for remove and swap, and two for a double', () => {
      expect(powerCost('remove')).toBe(1);
      expect(powerCost('swap')).toBe(1);
      expect(powerCost('double')).toBe(2);
      const removed = applyPower(
        powersMatch('remove', 'swap', rows('O . . .', '. . . .', '. . . .', '. . . .'), 6),
        'ana',
        { power: 'remove', cell: 0 },
      );
      if (!removed.ok) throw new Error(removed.reason);
      expect(removed.match.movesLeft).toEqual({ X: 5, O: 6 });
      const doubled = applyPower(powersMatch('double', 'swap', undefined, 6), 'ana', {
        power: 'double',
        entries: [left(0), left(1)],
      });
      if (!doubled.ok) throw new Error(doubled.reason);
      expect(doubled.match.movesLeft).toEqual({ X: 4, O: 6 });
    });

    it('refuses a double when the team has only one move left', () => {
      const match: Match = {
        ...powersMatch('double', 'swap', undefined, 6),
        movesLeft: { X: 1, O: 6 },
      };
      expect(applyPower(match, 'ana', { power: 'double', entries: [left(0), left(1)] })).toEqual({
        ok: false,
        reason: 'NOT_ENOUGH_MOVES',
      });
    });
  });
});
