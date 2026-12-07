import { describe, expect, it } from 'vitest';

import { compareStandings, rankStandings, roundPoints, totalPoints } from './cup.js';

describe('roundPoints', () => {
  it('gives 10, 8, 6, 4 and 2 for positions 1 to 5', () => {
    expect([1, 2, 3, 4, 5].map((position) => roundPoints(position, false))).toEqual([
      10, 8, 6, 4, 2,
    ]);
  });

  it('gives a shared position its points to every car on it', () => {
    // Positions 1, 1, 3: both leaders score as winners.
    expect([1, 1, 3].map((position) => roundPoints(position, false))).toEqual([10, 10, 6]);
  });

  it('gives nothing to a car whose player left', () => {
    expect(roundPoints(1, true)).toBe(0);
  });

  it('gives nothing past the last scoring position', () => {
    expect(roundPoints(6, false)).toBe(0);
  });
});

describe('standings', () => {
  it('adds the rounds raced, skipping the ones not raced', () => {
    expect(totalPoints({ rounds: [10, null, 6] })).toBe(16);
    expect(totalPoints({ rounds: [] })).toBe(0);
  });

  it('orders by points first', () => {
    expect(compareStandings({ rounds: [8, 8] }, { rounds: [10, 4] })).toBeLessThan(0);
  });

  it('breaks a points tie by wins, then second places', () => {
    const twoSeconds = { rounds: [8, 8, 4] };
    const oneWin = { rounds: [10, 4, 6] };
    // Both on 20: the win counts first.
    expect(compareStandings(oneWin, twoSeconds)).toBeLessThan(0);
    const winAndSecond = { rounds: [10, 8, 2] };
    const winAndThird = { rounds: [10, 6, 4] };
    expect(compareStandings(winAndSecond, winAndThird)).toBeLessThan(0);
  });

  it('shares a position between lines that are level on everything', () => {
    const ranked = rankStandings([
      { id: 'a', rounds: [6, 10] },
      { id: 'b', rounds: [10, 6] },
      { id: 'c', rounds: [8, 8] },
      { id: 'd', rounds: [null, 2] },
    ]);
    expect(ranked.map(({ standing, position }) => [standing.id, position])).toEqual([
      ['a', 1],
      ['b', 1],
      ['c', 3],
      ['d', 4],
    ]);
  });
});
