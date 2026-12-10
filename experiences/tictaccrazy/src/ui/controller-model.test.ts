import { describe, expect, it } from 'vitest';

import type { GamePublicState } from '../contracts.js';
import {
  countdownEffect,
  effectsFor,
  entryRing,
  lineCells,
  moveCellSelection,
  moveSelection,
} from './controller-model.js';

describe('entryRing', () => {
  it('lists every entry once, clockwise from the top left', () => {
    const ring = entryRing(4);
    expect(ring).toHaveLength(16);
    expect(new Set(ring.map((e) => `${e.edge}${String(e.index)}`)).size).toBe(16);
    expect(ring.slice(0, 5)).toEqual([
      { edge: 'top', index: 0 },
      { edge: 'top', index: 1 },
      { edge: 'top', index: 2 },
      { edge: 'top', index: 3 },
      { edge: 'right', index: 0 },
    ]);
    expect(ring.at(-1)).toEqual({ edge: 'left', index: 0 });
  });
});

describe('moveSelection', () => {
  it('starts at the first entry when nothing is selected', () => {
    expect(moveSelection(null, 'ArrowRight', 4)).toEqual({ edge: 'top', index: 0 });
    expect(moveSelection(null, 'ArrowLeft', 4)).toEqual({ edge: 'top', index: 0 });
  });

  it('right and down go to the next entry, left and up to the previous one', () => {
    const start = { edge: 'top', index: 1 } as const;
    expect(moveSelection(start, 'ArrowRight', 4)).toEqual({ edge: 'top', index: 2 });
    expect(moveSelection(start, 'ArrowDown', 4)).toEqual({ edge: 'top', index: 2 });
    expect(moveSelection(start, 'ArrowLeft', 4)).toEqual({ edge: 'top', index: 0 });
    expect(moveSelection(start, 'ArrowUp', 4)).toEqual({ edge: 'top', index: 0 });
  });

  it('wraps around the board', () => {
    expect(moveSelection({ edge: 'left', index: 0 }, 'ArrowRight', 4)).toEqual({
      edge: 'top',
      index: 0,
    });
    expect(moveSelection({ edge: 'top', index: 0 }, 'ArrowLeft', 4)).toEqual({
      edge: 'left',
      index: 0,
    });
  });

  it('walks the sides in order: top, right, bottom (right to left), left (bottom to top)', () => {
    let at = moveSelection(null, 'ArrowRight', 4);
    const seen = [`${at.edge}${String(at.index)}`];
    for (let step = 1; step < 16; step += 1) {
      at = moveSelection(at, 'ArrowRight', 4);
      seen.push(`${at.edge}${String(at.index)}`);
    }
    expect(seen).toEqual([
      'top0',
      'top1',
      'top2',
      'top3',
      'right0',
      'right1',
      'right2',
      'right3',
      'bottom3',
      'bottom2',
      'bottom1',
      'bottom0',
      'left3',
      'left2',
      'left1',
      'left0',
    ]);
  });
});

describe('lineCells', () => {
  it('is the row for the left and right entries and the column for the top and bottom ones', () => {
    expect(lineCells({ edge: 'left', index: 2 }, 4)).toEqual([8, 9, 10, 11]);
    expect(lineCells({ edge: 'right', index: 2 }, 4)).toEqual([8, 9, 10, 11]);
    expect(lineCells({ edge: 'top', index: 1 }, 4)).toEqual([1, 5, 9, 13]);
    expect(lineCells({ edge: 'bottom', index: 1 }, 4)).toEqual([1, 5, 9, 13]);
  });
});

describe('effectsFor', () => {
  const move = (overrides: Partial<NonNullable<GamePublicState['lastMove']>> = {}) => ({
    team: 'X' as const,
    edge: 'left' as const,
    index: 0,
    fallen: null,
    shifted: false,
    landedAt: 0,
    power: null,
    vanished: null,
    ...overrides,
  });
  const state = (overrides: Partial<Parameters<typeof effectsFor>[0]> = {}) => ({
    lastMove: move(),
    phase: 'playing' as const,
    winner: null,
    ...overrides,
  });

  it('plays nothing without a move', () => {
    expect(effectsFor(state({ lastMove: null }))).toEqual([]);
  });

  it('a mark entering free cells is an insert, a moved line is a push', () => {
    expect(effectsFor(state())).toEqual(['insert']);
    expect(effectsFor(state({ lastMove: move({ shifted: true }) }))).toEqual(['push']);
  });

  it('a mark falling off comes after the push', () => {
    expect(effectsFor(state({ lastMove: move({ shifted: true, fallen: 'O' }) }))).toEqual([
      'push',
      'fall',
    ]);
  });

  it('the winning move ends with the win sound; a draw has none', () => {
    const won = { phase: 'finished' as const, winner: { team: 'X' as const, cells: [0, 1, 2, 3] } };
    expect(effectsFor(state(won))).toEqual(['insert', 'win']);
    expect(effectsFor(state({ phase: 'finished' }))).toEqual(['insert']);
  });
});

describe('moveCellSelection', () => {
  const board = Array.from({ length: 9 }, () => null);

  it('selects the first empty cell when nothing is selected', () => {
    expect(moveCellSelection(null, 'ArrowRight', 3, board)).toBe(0);
    expect(
      moveCellSelection(null, 'ArrowDown', 3, ['X', 'O', null, null, null, null, null, null, null]),
    ).toBe(2);
    expect(
      moveCellSelection(
        null,
        'ArrowUp',
        3,
        Array.from({ length: 9 }, () => 'X'),
      ),
    ).toBe(0);
  });

  it('moves one cell and wraps around the board', () => {
    expect(moveCellSelection(4, 'ArrowRight', 3, board)).toBe(5);
    expect(moveCellSelection(4, 'ArrowLeft', 3, board)).toBe(3);
    expect(moveCellSelection(4, 'ArrowUp', 3, board)).toBe(1);
    expect(moveCellSelection(4, 'ArrowDown', 3, board)).toBe(7);
    expect(moveCellSelection(2, 'ArrowRight', 3, board)).toBe(0);
    expect(moveCellSelection(0, 'ArrowLeft', 3, board)).toBe(2);
    expect(moveCellSelection(1, 'ArrowUp', 3, board)).toBe(7);
    expect(moveCellSelection(7, 'ArrowDown', 3, board)).toBe(1);
  });
});

describe('effectsFor in the Ghost game', () => {
  const placed = {
    team: 'X' as const,
    edge: null,
    index: null,
    fallen: null,
    shifted: false,
    landedAt: 4,
  };

  it('a placement is an insert, and a mark that vanished adds the low sound', () => {
    expect(
      effectsFor({
        lastMove: { ...placed, power: null, vanished: null },
        phase: 'playing',
        winner: null,
      }),
    ).toEqual(['insert']);
    expect(
      effectsFor({
        lastMove: { ...placed, power: null, vanished: 0 },
        phase: 'playing',
        winner: null,
      }),
    ).toEqual(['insert', 'fall']);
  });
});

describe('countdownEffect', () => {
  it('ticks for each of the last seconds and ends on a higher note', () => {
    expect([6, 5, 4, 3, 2, 1].map((seconds) => countdownEffect(seconds, 6))).toEqual([
      'tick',
      'tick',
      'tick',
      'tick',
      'tick',
      'last',
    ]);
  });

  it('is silent while there is more time, and falls when the time is up', () => {
    expect(countdownEffect(7, 6)).toBeNull();
    expect(countdownEffect(0, 6)).toBe('timeUp');
    expect(countdownEffect(0, 3)).toBe('timeUp');
  });

  it('follows the urgency of fast turns', () => {
    expect(countdownEffect(4, 3)).toBeNull();
    expect(countdownEffect(3, 3)).toBe('tick');
    expect(countdownEffect(1, 3)).toBe('last');
  });
});
