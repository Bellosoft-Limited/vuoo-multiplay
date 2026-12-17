import { describe, expect, it } from 'vitest';

import { cellName, columnNumber, rowLetter } from './coordinates.js';

describe('coordinates', () => {
  it('letters the rows and numbers the columns from the top left', () => {
    expect([0, 1, 2, 3, 4].map(rowLetter)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect([0, 1, 2, 3, 4].map(columnNumber)).toEqual(['1', '2', '3', '4', '5']);
  });

  it('names a cell by its row and column', () => {
    expect(cellName(0, 0)).toBe('A-1');
    expect(cellName(2, 3)).toBe('C-4');
  });
});
