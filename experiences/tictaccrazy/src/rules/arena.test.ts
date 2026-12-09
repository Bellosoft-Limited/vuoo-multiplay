import { describe, expect, it } from 'vitest';

import {
  ARENA_MAX_STREAK,
  RANKING_SIZE,
  joinQueue,
  leaveArena,
  ranking,
  recordResult,
  rotate,
  startArena,
} from './arena.js';

/** Ana and Bia (X) against Caio and Duda (O); Eva, Fabi, Gabi and Hugo wait in this order. */
const table = () =>
  startArena({ X: ['ana', 'bia'], O: ['caio', 'duda'] }, ['eva', 'fabi', 'gabi', 'hugo']);

describe('the arena', () => {
  it('starts with the teams of the lobby, everyone else in the queue and no win', () => {
    const arena = table();
    expect(arena.teams).toEqual({ X: ['ana', 'bia'], O: ['caio', 'duda'] });
    expect(arena.queue).toEqual(['eva', 'fabi', 'gabi', 'hugo']);
    expect(arena.wins).toEqual({});
    expect(arena.streak).toEqual({ X: 0, O: 0 });
  });

  describe('a win', () => {
    it('counts a win for each person of the winning team and sends the loser out', () => {
      const arena = recordResult(table(), 'X');
      expect(arena.wins).toEqual({ ana: 1, bia: 1 });
      expect(arena.streak).toEqual({ X: 1, O: 0 });
      expect(arena.leaving).toEqual(['O']);
    });

    it('puts the loser at the end of the queue and brings the first two in on its side', () => {
      const next = rotate(recordResult(table(), 'X'));
      expect(next.teams).toEqual({ X: ['ana', 'bia'], O: ['eva', 'fabi'] });
      expect(next.queue).toEqual(['gabi', 'hugo', 'caio', 'duda']);
      expect(next.streak).toEqual({ X: 1, O: 0 });
      expect(next.leaving).toEqual([]);
    });

    it('lets the winner stay at most two matches in a row, then it leaves too', () => {
      expect(ARENA_MAX_STREAK).toBe(2);
      const first = rotate(recordResult(table(), 'X'));
      const second = recordResult(first, 'X');
      expect(second.streak.X).toBe(2);
      expect(second.leaving).toEqual(['O', 'X']);
      const next = rotate(second);
      // The loser goes first: eva and fabi (O) leave for gabi and hugo; then X leaves for the two who came out.
      expect(next.teams).toEqual({ X: ['caio', 'duda'], O: ['gabi', 'hugo'] });
      expect(next.queue).toEqual(['eva', 'fabi', 'ana', 'bia']);
      expect(next.streak).toEqual({ X: 0, O: 0 });
    });

    it('the win of a team at the other side counts the same: the sides do not matter', () => {
      const arena = recordResult(table(), 'O');
      expect(arena.wins).toEqual({ caio: 1, duda: 1 });
      expect(arena.leaving).toEqual(['X']);
      expect(rotate(arena).teams).toEqual({ X: ['eva', 'fabi'], O: ['caio', 'duda'] });
    });
  });

  describe('a draw', () => {
    it('sends both teams out with no win, and replaces them with the queue', () => {
      const arena = recordResult(table(), null);
      expect(arena.wins).toEqual({});
      expect(arena.leaving).toEqual(['X', 'O']);
      const next = rotate(arena);
      expect(next.teams).toEqual({ X: ['eva', 'fabi'], O: ['gabi', 'hugo'] });
      expect(next.queue).toEqual(['ana', 'bia', 'caio', 'duda']);
    });
  });

  describe('a short queue', () => {
    it('keeps a team the queue cannot replace, and resets its streak', () => {
      const arena = startArena({ X: ['ana', 'bia'], O: ['caio', 'duda'] }, ['eva']);
      const next = rotate(recordResult(arena, 'X'));
      expect(next.teams).toEqual({ X: ['ana', 'bia'], O: ['caio', 'duda'] });
      expect(next.queue).toEqual(['eva']);
      expect(next.streak).toEqual({ X: 1, O: 0 });
    });

    it('with only two waiting, the team that just lost comes back for the winner that must leave', () => {
      const arena = startArena({ X: ['ana', 'bia'], O: ['caio', 'duda'] }, ['eva', 'fabi']);
      const two = recordResult(rotate(recordResult(arena, 'X')), 'X');
      expect(two.leaving).toEqual(['O', 'X']);
      const next = rotate(two);
      // The loser (eva and fabi) leaves first and caio and duda return; then eva and fabi, now first in the queue,
      // take the place of the winner.
      expect(next.teams).toEqual({ X: ['eva', 'fabi'], O: ['caio', 'duda'] });
      expect(next.queue).toEqual(['ana', 'bia']);
      expect(next.streak).toEqual({ X: 0, O: 0 });
    });

    it('replaces a team of one with one person, in a one against one table', () => {
      const arena = startArena({ X: ['ana'], O: ['bia'] }, ['caio', 'duda']);
      const next = rotate(recordResult(arena, 'O'));
      expect(next.teams).toEqual({ X: ['caio'], O: ['bia'] });
      expect(next.queue).toEqual(['duda', 'ana']);
    });

    it('with an empty queue the same teams play again', () => {
      const arena = startArena({ X: ['ana'], O: ['bia'] }, []);
      const next = rotate(recordResult(arena, 'X'));
      expect(next.teams).toEqual({ X: ['ana'], O: ['bia'] });
    });
  });

  describe('people coming and going', () => {
    it('puts a newcomer at the end of the queue, once', () => {
      const arena = joinQueue(joinQueue(table(), 'ivo'), 'ivo');
      expect(arena.queue).toEqual(['eva', 'fabi', 'gabi', 'hugo', 'ivo']);
    });

    it('removes someone who left from the table or the queue, and from the ranking', () => {
      const won = recordResult(table(), 'X');
      const left = leaveArena(leaveArena(won, 'eva'), 'bia');
      expect(left.teams.X).toEqual(['ana']);
      expect(left.queue).toEqual(['fabi', 'gabi', 'hugo']);
      expect(left.wins).toEqual({ ana: 1 });
    });
  });

  describe('ranking', () => {
    it('lists the people with most wins first, the earlier seat ahead on a tie, without anyone at zero', () => {
      let arena = table();
      for (const winner of ['X', 'X', 'O'] as const) arena = rotate(recordResult(arena, winner));
      const order = ['ana', 'bia', 'caio', 'duda', 'eva', 'fabi', 'gabi', 'hugo'];
      expect(ranking(arena, order)).toEqual([
        { id: 'ana', wins: 2 },
        { id: 'bia', wins: 2 },
        { id: 'gabi', wins: 1 },
        { id: 'hugo', wins: 1 },
      ]);
    });

    it('shows at most five people', () => {
      expect(RANKING_SIZE).toBe(5);
      const arena = startArena({ X: ['a'], O: ['b'] }, [], {
        a: 3,
        b: 2,
        c: 2,
        d: 1,
        e: 1,
        f: 1,
        g: 1,
      });
      expect(ranking(arena)).toHaveLength(5);
    });
  });
});
